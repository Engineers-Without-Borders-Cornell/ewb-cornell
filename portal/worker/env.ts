export interface Env {
  DB: D1Database;
  BUCKET?: R2Bucket;
  DEV_LOGIN?: string;
  STORAGE: "r2" | "drive";
  STORAGE_CAP_GB: string;
  GOOGLE_CLIENT_ID: string;
  SESSION_KEY: string;
  QR_KEY: string;
  OPS_KEY: string;
  DRIVE_CLIENT_ID?: string;
  DRIVE_CLIENT_SECRET?: string;
  DRIVE_REFRESH_TOKEN?: string;
  DRIVE_FOLDER_ID?: string;
  SLACK_WEBHOOK_URL?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  /** Optional secret: JSON of netid to the name the sign-in welcome shows them, e.g. {"abc123":"Captain"}. Kept out of the repo, and sent only to that person. */
  GREETINGS?: string;
}
