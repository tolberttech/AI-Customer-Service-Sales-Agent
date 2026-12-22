/** Only same-site paths, so a crafted link cannot send someone elsewhere after signing in. */
export const safeNext = (v: string | undefined) => (v && /^\/(?![/\\])[\w\-/?=&.%]*$/.test(v) ? v : "/app");
