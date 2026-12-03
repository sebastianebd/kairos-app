import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { MAX_PDF_BYTES, UNIT_PDF_BUCKET } from "@/lib/storage-constants";

export { MAX_PDF_BYTES, UNIT_PDF_BUCKET };

let cachedClient: S3Client | null = null;

function getBucketName(): string {
  return process.env.S3_BUCKET_NAME?.trim() || UNIT_PDF_BUCKET;
}

function resolveObjectKey(storageKey: string): string {
  const prefix = (process.env.S3_KEY_PREFIX ?? "").trim().replace(/^\/+|\/+$/g, "");
  return prefix ? `${prefix}/${storageKey}` : storageKey;
}

function getS3Client(): S3Client {
  if (cachedClient) return cachedClient;

  const endpoint = process.env.S3_ENDPOINT?.trim();
  const region = process.env.S3_REGION?.trim() || "us-east-005";
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error("S3_ENDPOINT, S3_ACCESS_KEY_ID o S3_SECRET_ACCESS_KEY no están configuradas");
  }

  cachedClient = new S3Client({
    region,
    endpoint: new URL(endpoint).origin,
    forcePathStyle: true,
    // Requerido para URLs firmadas PUT en Backblaze B2 / S3 compatibles con AWS SDK v3
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId, secretAccessKey },
  });
  return cachedClient;
}

export function buildUnitPdfKey(classId: string): string {
  return `units/${classId}/${crypto.randomUUID()}.pdf`;
}

export type StorageAdapter = {
  createSignedUploadUrl: (storageKey: string) => Promise<{ signedUrl: string; token: string; path: string }>;
  createSignedDownloadUrl: (storageKey: string, expiresInSeconds?: number) => Promise<string>;
  getObjectInfo: (storageKey: string) => Promise<{ size: number; contentType?: string } | null>;
  downloadBuffer: (storageKey: string) => Promise<Buffer>;
  removeObject: (storageKey: string) => Promise<void>;
};

export const storage: StorageAdapter = {
  async createSignedUploadUrl(storageKey) {
    const command = new PutObjectCommand({
      Bucket: getBucketName(),
      Key: resolveObjectKey(storageKey),
      ContentType: "application/pdf",
    });
    const signedUrl = await getSignedUrl(getS3Client(), command, { expiresIn: 300 });
    return { signedUrl, token: "", path: storageKey };
  },

  async createSignedDownloadUrl(storageKey, expiresInSeconds = 60) {
    const command = new GetObjectCommand({
      Bucket: getBucketName(),
      Key: resolveObjectKey(storageKey),
      ResponseContentDisposition: 'attachment; filename="unidad.pdf"',
      ResponseContentType: "application/pdf",
    });
    return getSignedUrl(getS3Client(), command, { expiresIn: expiresInSeconds });
  },

  async getObjectInfo(storageKey) {
    try {
      const res = await getS3Client().send(
        new HeadObjectCommand({
          Bucket: getBucketName(),
          Key: resolveObjectKey(storageKey),
        }),
      );
      return {
        size: Number(res.ContentLength ?? 0),
        contentType: res.ContentType,
      };
    } catch {
      return null;
    }
  },

  async downloadBuffer(storageKey) {
    const res = await getS3Client().send(
      new GetObjectCommand({
        Bucket: getBucketName(),
        Key: resolveObjectKey(storageKey),
      }),
    );
    if (!res.Body) {
      throw new Error("No se pudo descargar el PDF desde Storage");
    }
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  },

  async removeObject(storageKey) {
    try {
      await getS3Client().send(
        new DeleteObjectCommand({
          Bucket: getBucketName(),
          Key: resolveObjectKey(storageKey),
        }),
      );
    } catch (err) {
      console.error("[storage] error eliminando objeto:", storageKey, err instanceof Error ? err.message : err);
    }
  },
};
