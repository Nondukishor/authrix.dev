import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ConsoleApp } from "@/app/components/console";

type Props = {
  params: Promise<{ realm: string; kind: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { kind } = await params;
  return { title: kind === "admin" ? "Organization administration" : "Your account" };
}

export default async function ConsolePage({ params }: Props) {
  const { realm, kind } = await params;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(realm)) notFound();
  if (kind !== "account" && kind !== "admin") notFound();
  return <ConsoleApp realm={realm} kind={kind} />;
}
