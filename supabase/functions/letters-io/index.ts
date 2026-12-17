// Reads and writes files in the Letters storage for server-side jobs (called through pg_net with the cron secret).
// POST {get: "<file_path>"} -> {b64}
// POST {build: {base: "<file_path of a .docx>", xml_z: "<raw-deflate base64 of a new word/document.xml>", name, file_name}}
//   -> a copy of the base letter with that document.xml, saved as a new letter; returns the letters row.
//   Add replace_id: <letters.id> to overwrite that letter's file in place instead (same row, same path).
// POST {put: {name, file_name, mime, b64}} -> the new letters row.
// Deployed with verify_jwt = false; every call must carry the cron secret (checked against Vault).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { decodeBase64, encodeBase64 } from "jsr:@std/encoding@1/base64";
import { inflateSync, unzipSync, zipSync } from "npm:fflate@0.8.2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function save(bytes: Uint8Array, name: string, fileName: string, mime: string) {
  const path = `${crypto.randomUUID()}/${fileName.replace(/[^\w.\-]+/g, "_")}`;
  const up = await db.storage.from("letters").upload(path, bytes, { contentType: mime });
  if (up.error) return json({ error: up.error.message }, 400);
  const { data, error } = await db.from("letters").insert({ name: name || fileName, file_path: path, file_name: fileName, file_size: bytes.length, mime }).select().single();
  if (error) { await db.storage.from("letters").remove([path]); return json({ error: error.message }, 400); }
  return json(data);
}

async function replace(id: number, bytes: Uint8Array) {
  const { data: row, error } = await db.from("letters").select("id, file_path").eq("id", id).single();
  if (error || !row) return json({ error: error?.message || "letter not found" }, 404);
  const up = await db.storage.from("letters").upload(row.file_path, bytes, { contentType: DOCX, upsert: true });
  if (up.error) return json({ error: up.error.message }, 400);
  const res = await db.from("letters").update({ file_size: bytes.length, updated_at: new Date().toISOString() }).eq("id", id).select().single();
  if (res.error) return json({ error: res.error.message }, 400);
  return json(res.data);
}

Deno.serve(async (req) => {
  const secret = req.headers.get("x-cron-secret");
  if (!secret) return json({ error: "forbidden" }, 403);
  const { data: ok } = await db.rpc("check_cron_secret", { p_secret: secret });
  if (ok !== true) return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));
  if (typeof body.get === "string") {
    const { data, error } = await db.storage.from("letters").download(body.get);
    if (error) return json({ error: error.message }, 400);
    return json({ b64: encodeBase64(new Uint8Array(await data.arrayBuffer())) });
  }
  if (body.build?.base && body.build?.xml_z && body.build?.file_name) {
    const { data, error } = await db.storage.from("letters").download(body.build.base);
    if (error) return json({ error: error.message }, 400);
    const files = unzipSync(new Uint8Array(await data.arrayBuffer()));
    if (!files["word/document.xml"]) return json({ error: "base is not a Word file" }, 400);
    files["word/document.xml"] = inflateSync(decodeBase64(body.build.xml_z));
    if (body.build.replace_id) return replace(Number(body.build.replace_id), zipSync(files, { level: 6 }));
    return save(zipSync(files, { level: 6 }), body.build.name, body.build.file_name, DOCX);
  }
  if (body.put?.b64 && body.put?.file_name) return save(decodeBase64(body.put.b64), body.put.name, body.put.file_name, body.put.mime || "application/octet-stream");
  return json({ error: "nothing to do" }, 400);
});
