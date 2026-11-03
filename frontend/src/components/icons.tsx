import type { SVGProps } from "react";

// Stroke icons (lucide-style paths) sized by className; decorative, so hidden from screen readers.
function Icon({ paths, className = "size-4", ...rest }: SVGProps<SVGSVGElement> & { paths: string[] }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className} {...rest}>
      {paths.map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

type P = SVGProps<SVGSVGElement>;
export const ClockIcon = (p: P) => <Icon paths={["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "M12 6v6l4 2"]} {...p} />;
export const SendIcon = (p: P) => <Icon paths={["M22 2 11 13", "M22 2 15 22l-4-9-9-4 20-7Z"]} {...p} />;
export const SearchIcon = (p: P) => <Icon paths={["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z", "m21 21-4.3-4.3"]} {...p} />;
export const RefreshIcon = (p: P) => <Icon paths={["M21 12a9 9 0 1 1-2.6-6.4L21 8", "M21 3v5h-5"]} {...p} />;
export const UploadIcon = (p: P) => <Icon paths={["M12 15V3", "m7 8 5-5 5 5", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"]} {...p} />;
export const ArrowLeftIcon = (p: P) => <Icon paths={["M19 12H5", "m12 19-7-7 7-7"]} {...p} />;
export const ChevronDownIcon = (p: P) => <Icon paths={["m6 9 6 6 6-6"]} {...p} />;
export const LogoutIcon = (p: P) => <Icon paths={["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "m16 17 5-5-5-5", "M21 12H9"]} {...p} />;
export const QueueIcon = (p: P) => <Icon paths={["M3 6h18", "M3 12h18", "M3 18h12"]} {...p} />;
export const AlertIcon = (p: P) => <Icon paths={["M12 9v4", "M12 17h.01", "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"]} {...p} />;
export const XIcon = (p: P) => <Icon paths={["M18 6 6 18", "m6 6 12 12"]} {...p} />;
export const PlusIcon = (p: P) => <Icon paths={["M12 5v14", "M5 12h14"]} {...p} />;

// Slack mark, simplified to one color.
export function SlackIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M5 15a2 2 0 1 1-2-2h2v2Zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5ZM9 5a2 2 0 1 1 2-2v2H9Zm0 1a2 2 0 1 1 0 4H4a2 2 0 1 1 0-4h5Zm10 3a2 2 0 1 1 2 2h-2V9Zm-1 0a2 2 0 1 1-4 0V4a2 2 0 1 1 4 0v5Zm-3 10a2 2 0 1 1-2 2v-2h2Zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5Z" />
    </svg>
  );
}

// Google "G" in brand colors for the sign-in button.
export function GoogleIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={className}>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5Z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7Z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44Z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5Z" />
    </svg>
  );
}
