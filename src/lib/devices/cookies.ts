// Device-limit cookies. The key is a random id per browser; the check cookie throttles database calls.
export const DEVICE_COOKIE = "let_dev";
export const DEVICE_CHECK_COOKIE = "let_dev_ok";
export const DEVICE_CHECK_SECONDS = 600;
export const DEVICE_COOKIE_OPTIONS = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" } as const;
