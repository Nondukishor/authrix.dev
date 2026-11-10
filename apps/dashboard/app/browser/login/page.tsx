import { redirect } from "next/navigation";

type Props = {
  searchParams: Promise<{ return_to?: string | string[] }>;
};

export default async function BrowserLoginAlias({ searchParams }: Props): Promise<never> {
  const query = await searchParams;
  const params = new URLSearchParams();
  const returnTo = query.return_to;
  for (const value of Array.isArray(returnTo) ? returnTo : returnTo ? [returnTo] : []) {
    params.append("return_to", value);
  }
  if (!returnTo && process.env.SELF_SIGNUP_REALM) {
    params.set("return_to", `/realms/${process.env.SELF_SIGNUP_REALM}/console/account`);
  }
  const queryString = params.toString();
  redirect(queryString ? `/login?${queryString}` : "/login");
}
