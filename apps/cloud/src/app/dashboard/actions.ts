"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { forgetInsights } from "@/server/insights";
import { currentAccount, SESSION_COOKIE } from "@/server/session";
import {
  createApiKey,
  createEmbed,
  deleteAccount,
  deleteSession,
  revokeApiKey,
  revokeEmbed,
} from "@/server/store";

export interface CreateKeyState {
  key?: string;
  name?: string;
  error?: string;
}

/** A form field as text; anything else (such as a file) counts as empty. */
function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

async function requireAccount() {
  const session = await currentAccount();
  if (!session) redirect("/signin");
  return session;
}

export async function createKeyAction(
  _previous: CreateKeyState,
  form: FormData,
): Promise<CreateKeyState> {
  const { cloud, accountId } = await requireAccount();
  const metrics = form
    .getAll("metrics")
    .filter((value): value is string => typeof value === "string");
  if (metrics.length === 0) return { error: "Choose at least one metric." };
  const { key, record } = await createApiKey(cloud.db, accountId, field(form, "name"), metrics);
  revalidatePath("/dashboard");
  return { key, name: record.name };
}

export async function revokeKeyAction(form: FormData): Promise<void> {
  const { cloud, accountId } = await requireAccount();
  await revokeApiKey(cloud.db, accountId, field(form, "id"));
  revalidatePath("/dashboard");
}

export async function createEmbedAction(form: FormData): Promise<void> {
  const { cloud, accountId } = await requireAccount();
  const metrics = form
    .getAll("metrics")
    .filter((value): value is string => typeof value === "string");
  if (metrics.length > 0) await createEmbed(cloud.db, accountId, metrics);
  revalidatePath("/dashboard");
}

export async function revokeEmbedAction(form: FormData): Promise<void> {
  const { cloud, accountId } = await requireAccount();
  await revokeEmbed(cloud.db, accountId, field(form, "token"));
  revalidatePath("/dashboard");
}

export async function signOutAction(): Promise<void> {
  const store = await cookies();
  const { cloud } = await requireAccount();
  await deleteSession(cloud.db, store.get(SESSION_COOKIE)?.value);
  store.delete(SESSION_COOKIE);
  redirect("/");
}

/** Revokes WearKit's access at Google and deletes the account, keys, badges, and sessions. */
export async function deleteAccountAction(form: FormData): Promise<void> {
  if (form.get("confirm") !== "delete") redirect("/dashboard?error=confirm");
  const { cloud, accountId } = await requireAccount();
  await cloud.wearkit.disconnect(accountId);
  await deleteAccount(cloud.db, accountId);
  forgetInsights(accountId);
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/signin?deleted=1");
}
