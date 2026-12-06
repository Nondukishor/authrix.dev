"use client";

import Link from "next/link";

export default function DashboardGlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          background: "#0A0D14",
          color: "#E9EDF3",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        <main
          role="alert"
          style={{
            width: "min(100%, 520px)",
            padding: "32px",
            borderRadius: "12px",
            background: "#131824",
            border: "1px solid #242E42",
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: "12px",
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "#5AB9FC",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            }}
          >
            500 · CONSOLE ERROR
          </p>
          <h1 style={{ margin: "12px 0 8px", fontSize: "24px", lineHeight: 1.25 }}>
            isauthrisk.com Console encountered an error
          </h1>
          <p style={{ margin: 0, color: "#9BA8BF", lineHeight: 1.6 }}>
            An unexpected error prevented the console from rendering. Retry the view or return to
            your workspaces.
          </p>
          {error.digest ? (
            <p
              style={{
                margin: "16px 0 0",
                padding: "10px 12px",
                borderRadius: "6px",
                background: "#0A0D14",
                border: "1px solid #242E42",
                fontSize: "12px",
                color: "#9BA8BF",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              }}
            >
              Reference: {error.digest}
            </p>
          ) : null}
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "24px" }}>
            <button
              type="button"
              onClick={reset}
              style={{
                minHeight: "44px",
                padding: "0 20px",
                borderRadius: "8px",
                border: "none",
                background: "#1A4BE0",
                color: "#FFFFFF",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            <Link
              href="/workspaces"
              style={{
                minHeight: "44px",
                padding: "0 20px",
                borderRadius: "8px",
                border: "1px solid rgba(233,237,243,0.22)",
                color: "#E9EDF3",
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
                fontWeight: 600,
              }}
            >
              Back to workspaces
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
