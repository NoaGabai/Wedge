/** The app's Google client ID. It is public, not a secret. While it is empty, Google Drive does not appear in the app. */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
export const DRIVE_READY = !!GOOGLE_CLIENT_ID && import.meta.env.MODE !== 'single'
