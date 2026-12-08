/**
 * Driver avatar: public/demo/avatar.jpg by default; NEXT_PUBLIC_AVATAR_URL overrides it.
 * Set NEXT_PUBLIC_AVATAR_URL=none to use the neutral illustrated avatar instead.
 */
export function Avatar({ size = 8.6 }: { size?: number }) {
  const env = process.env.NEXT_PUBLIC_AVATAR_URL;
  const url = env === "none" ? undefined : env || "/demo/avatar.jpg";
  return (
    <span className="avatar" style={{ width: `${size}rem`, height: `${size}rem` }} aria-hidden="true">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" />
      ) : (
        <svg viewBox="0 0 64 64">
          <defs>
            <linearGradient id="av-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f1c9a5" />
              <stop offset="1" stopColor="#b98a64" />
            </linearGradient>
            <linearGradient id="av-hair" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f4dca6" />
              <stop offset="1" stopColor="#c99c5c" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" fill="#3b3f46" />
          <path d="M14 64c0-12 8-20 18-20s18 8 18 20Z" fill="#e8e3dc" />
          <path d="M16 34c-2-14 5-24 16-24s18 10 16 24l-3 14H19Z" fill="url(#av-hair)" />
          <ellipse cx="32" cy="31" rx="10.5" ry="12.5" fill="url(#av-bg)" />
          <path d="M21 26c3-8 9-11 16-10 4 1 7 4 7 9-5-4-12-5-23 1Z" fill="url(#av-hair)" />
        </svg>
      )}
    </span>
  );
}
