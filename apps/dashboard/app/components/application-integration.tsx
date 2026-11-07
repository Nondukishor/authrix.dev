"use client";

import { identityColors } from "../design-tokens";


import { Button, Box } from "@mui/material";
import { useEffect, useRef, useState } from "react";

const storageKey = "identity.dashboard.test-login";
const maxAge = 5 * 60 * 1000;
const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

export function ApplicationIntegration({ realm, app }: {
  realm: string;
  app: { client_id: string; confidential: boolean; redirect_uris: string[] };
}) {
  const [origin, setOrigin] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const callback = `${origin}/dashboard/test-login`;
  const endpoints = `/realms/${realm}/protocol/openid-connect`;
  const testReady = !app.confidential && origin.startsWith("https://") && app.redirect_uris.includes(callback);

  const start = async () => {
    try {
      const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      sessionStorage.setItem(storageKey, JSON.stringify({realm, client: app.client_id, state, verifier, started: Date.now()}));
      const params = new URLSearchParams({
        client_id: app.client_id, redirect_uri: callback, response_type: "code", scope: "openid",
        state, code_challenge: challenge, code_challenge_method: "S256",
      });
      window.location.assign(`${endpoints}/auth?${params}`);
    } catch {
      setError("Could not start the authorization test in this browser.");
    }
  };

  return (
    <Box component="section" sx={{"mt":2,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1.5},"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":1.5}}>
      <Box component="h3" sx={{"fontWeight":600}}>Integration settings</Box>
      <Box component="p" sx={{"color":identityColors.muted}}>Use OIDC discovery with an authorization code flow and S256 PKCE. Validate issuer, ID token signature, audience, expiry, state, and nonce in your application.</Box>
      {origin ? <Box component="pre" sx={{"overflowX":"auto","borderRadius":"8px","backgroundColor":identityColors.background,"p":1.5,"fontSize":"0.75rem"}}>{JSON.stringify({
        discoveryUrl: `${origin}/realms/${realm}/.well-known/openid-configuration`,
        clientId: app.client_id,
        redirectUri: app.redirect_uris[0],
        responseType: "code", scope: "openid", pkceMethod: "S256",
      }, null, 2)}</Box> : null}
      {testReady ? (
        <Button  type="button" onClick={() => void start()}  variant="text">Run test login</Button>
      ) : app.confidential ? (
        <Box component="p" sx={{"color":identityColors.muted}}>Run the confidential client flow from your application server using its stored secret.</Box>
      ) : <Box component="p" sx={{"overflowWrap":"anywhere","color":identityColors.muted}}>To enable the browser test, register this dashboard’s exact HTTPS callback: {callback}</Box>}
      {error ? <p role="alert">{error}</p> : null}
    </Box>
  );
}

export function ApplicationTestResult() {
  const [status, setStatus] = useState("Checking authorization…");
  const consumed = useRef(false);
  const [returnHref, setReturnHref] = useState("/dashboard");

  useEffect(() => {
    if (consumed.current) return;
    consumed.current = true;
    const run = async () => {
      const query = new URLSearchParams(window.location.search);
      window.history.replaceState(null, "", window.location.pathname);
      const saved = sessionStorage.getItem(storageKey);
      sessionStorage.removeItem(storageKey);
      if (!saved) throw new Error();
      const { realm, client, state, verifier, started } = JSON.parse(saved);
      if (typeof realm !== "string" || !/^[a-f0-9-]{36}$/.test(realm) ||
          typeof started !== "number" || Date.now() - started > maxAge ||
          typeof state !== "string" || !state || query.getAll("state").length !== 1 ||
          query.get("state") !== state || query.getAll("code").length !== 1 || query.has("error")) throw new Error();
      const code = query.get("code");
      if (!code) throw new Error();
      setReturnHref(`/dashboard?${new URLSearchParams({realm, section: "applications"})}`);
      const endpoints = `/realms/${realm}/protocol/openid-connect`;
      const tokenResponse = await fetch(`${endpoints}/token`, {
        method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: client, code,
          code_verifier: verifier, redirect_uri: `${window.location.origin}/dashboard/test-login` }),
      });
      if (!tokenResponse.ok) throw new Error();
      const { access_token, refresh_token } = await tokenResponse.json();
      if (typeof access_token !== "string" || !access_token) throw new Error();
      try {
        const response = await fetch(`${endpoints}/userinfo`, {
          headers: { Authorization: `Bearer ${access_token}` },
          credentials: "omit", cache: "no-store", redirect: "error",
        });
        if (!response.ok || typeof (await response.json()).sub !== "string") throw new Error();
      } finally {
        const revoked = await fetch(`${endpoints}/revoke`, {
          method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
          body: new URLSearchParams({ client_id: client,
            token: typeof refresh_token === "string" && refresh_token ? refresh_token : access_token }),
        });
        if (!revoked.ok) throw new Error();
      }
      setStatus("Authorization code, PKCE, and UserInfo checks passed.");
    };
    void run().catch(() => setStatus("Test login failed. Start a new test from Applications."));
  }, []);

  return (
    <Box component="main" sx={{"mx":"auto","maxWidth":"36rem","px":2.5,"py":6}}>
      <Box component="h1" sx={{"fontSize":"1.5rem","fontWeight":600}}>Application test login</Box>
      <Box component="p" role="status" sx={{"mt":1.5}}>{status}</Box>
      <Box component="a" sx={{"mt":2,"display":"inline-flex","minHeight":5.5,"alignItems":"center","textDecoration":"underline"}} href={returnHref}>Return to workspace</Box>
    </Box>
  );
}
