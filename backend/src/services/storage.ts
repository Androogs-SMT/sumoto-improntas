import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config.js';

const s3 = config.STORAGE_DRIVER === 's3'
  ? new S3Client({
      region: config.S3_REGION, endpoint: config.S3_ENDPOINT,
      credentials: config.S3_ACCESS_KEY_ID ? { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY! } : undefined,
    })
  : null;

function ruta(key: string) {
  const base = resolve(config.STORAGE_DIR);
  const r = resolve(base, key);
  if (!r.startsWith(base + sep)) throw new Error('Llave inválida');
  return r;
}

export async function guardar(key: string, data: Buffer) {
  if (s3) return void (await s3.send(new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: data, ContentType: 'image/jpeg' })));
  await mkdir(dirname(ruta(key)), { recursive: true });
  await writeFile(ruta(key), data);
}

export async function leer(key: string): Promise<Buffer> {
  if (s3) {
    const o = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
    return Buffer.from(await o.Body!.transformToByteArray());
  }
  return readFile(ruta(key));
}
