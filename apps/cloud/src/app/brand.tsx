/** The GitHub mark (Octicons "mark-github"), drawn in the current text color. */
export function GitHubIcon({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"
      />
    </svg>
  );
}

export const REPOSITORY = "https://github.com/aaryanved/Open-WearKit";

export function GitHubLink({ size = 26 }: { size?: number }) {
  return (
    <a className="github" href={REPOSITORY} aria-label="WearKit on GitHub">
      <GitHubIcon size={size} />
    </a>
  );
}

/** The small heart and spaced wordmark used in the app header. */
export function BrandMark({ href = "/" }: { href?: string }) {
  return (
    <a className="brand" href={href} aria-label="WearKit home">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 21s-8.5-5.3-8.5-11.4C3.5 6.6 5.7 4.5 8.4 4.5c1.6 0 2.9.8 3.6 2 .7-1.2 2-2 3.6-2 2.7 0 4.9 2.1 4.9 5.1C20.5 15.7 12 21 12 21Z"
        />
      </svg>
      WEARKIT
    </a>
  );
}
