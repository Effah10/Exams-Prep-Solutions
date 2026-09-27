#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

const ADMIN_EMAIL = "tabtechsystems@gmail.com";
const DEFAULT_FULL_NAME = "TabTech Systems";
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72;

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

loadEnvFile(join(rootDir, ".env.local"));
loadEnvFile(join(rootDir, ".env"));

await main().catch((error) => {
  const message = error instanceof Error ? error.message : "Admin setup failed.";
  console.error(message);
  process.exitCode = 1;
});

async function main() {
  const supabaseUrl = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  if (!input.isTTY || !output.isTTY) {
    throw new Error("Run this command in an interactive terminal so the password is not echoed.");
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  output.write(`Creating or promoting the local admin account for ${ADMIN_EMAIL}.\n`);

  const existing = await findUserByEmail(admin, ADMIN_EMAIL);

  if (existing) {
    output.write("An account already exists for that email. The password will not be changed.\n");
    await ensureAdminProfile(admin, existing.id, existing.email ?? ADMIN_EMAIL, null, {
      created: false,
    });
    return;
  }

  const fullName = (await promptLine(`Full name [${DEFAULT_FULL_NAME}]: `)).trim() || DEFAULT_FULL_NAME;
  const password = await promptHidden("Password: ");
  const confirm = await promptHidden("Confirm password: ");

  if (password !== confirm) {
    throw new Error("Passwords do not match.");
  }

  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: ADMIN_EMAIL,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
    },
  });

  if (error || !data.user) {
    throw new Error(error?.message ?? "The admin account could not be created.");
  }

  await ensureAdminProfile(admin, data.user.id, ADMIN_EMAIL, fullName, {
    created: true,
  });
}

async function ensureAdminProfile(admin, userId, email, fullName, options) {
  const profile = await waitForProfile(admin, userId);

  if (!profile) {
    if (!fullName) {
      throw new Error("The admin profile is missing and a name was not provided.");
    }

    const { error } = await admin.from("profiles").insert({
      id: userId,
      role: "admin",
      full_name: fullName,
      is_active: true,
    });

    if (error) {
      throw new Error("The admin profile could not be created.");
    }

    await writePromotionAudit(admin, userId, {
      source: "admin_setup_script",
      email,
      created_user: options.created,
      created_profile: true,
    });
    output.write(`Admin role assigned for ${email}. Sign in at /admin/login.\n`);
    printBootstrapNote(userId);
    return;
  }

  if (profile.role === "admin" && profile.is_active) {
    output.write(`Admin access is already in place for ${email}. Sign in at /admin/login.\n`);
    printBootstrapNote(userId);
    return;
  }

  if (profile.role !== "admin") {
    throw new Error(
      `${email} belongs to an existing ${profile.role} account. This script never converts an existing account into an administrator; use a separate email for the admin account.`,
    );
  }

  const patch = {
    role: "admin",
    is_active: true,
  };

  if (fullName) {
    patch.full_name = fullName;
  }

  const { error } = await admin.from("profiles").update(patch).eq("id", userId);

  if (error) {
    throw new Error("The existing profile could not be promoted to admin.");
  }

  await writePromotionAudit(admin, userId, {
    source: "admin_setup_script",
    email,
    created_user: options.created,
    previous_role: profile.role,
  });

  output.write(`Admin role assigned for ${email}. Sign in at /admin/login.\n`);
  printBootstrapNote(userId);
}

async function writePromotionAudit(admin, userId, metadata) {
  const { error } = await admin.from("admin_audit_logs").insert({
    admin_id: userId,
    action: "promote_admin",
    entity_type: "profiles",
    entity_id: userId,
    metadata,
  });

  if (error) {
    throw new Error("The admin role was set, but the audit log could not be written.");
  }
}

async function waitForProfile(admin, userId) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      throw new Error("The admin profile could not be loaded.");
    }

    if (data) {
      return data;
    }

    await delay(250);
  }

  return null;
}

async function findUserByEmail(admin, email) {
  const target = email.toLowerCase();
  let page = 1;
  const perPage = 200;

  while (page <= 50) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });

    if (error) {
      throw new Error("Existing accounts could not be checked.");
    }

    const users = data.users ?? [];
    const match = users.find((user) => user.email?.toLowerCase() === target);

    if (match) {
      return match;
    }

    if (users.length < perPage) {
      return null;
    }

    page += 1;
  }

  throw new Error("Existing accounts could not be checked.");
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`${name} is missing. Add it to .env.local and run this command again.`);
  }

  if (name === "SUPABASE_SERVICE_ROLE_KEY" && value.startsWith("NEXT_PUBLIC_")) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY must remain a server-only secret.");
  }

  return value;
}

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) {
    return;
  }

  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();

    if (!key || process.env[key] !== undefined) {
      continue;
    }

    let value = trimmed.slice(separator + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

async function promptLine(label) {
  const rl = createInterface({ input, output });

  try {
    return await rl.question(label);
  } finally {
    rl.close();
  }
}

function promptHidden(label) {
  return new Promise((resolve, reject) => {
    output.write(label);

    const previousEncoding = input.readableEncoding;
    input.setRawMode?.(true);
    input.resume();
    input.setEncoding("utf8");

    let value = "";

    const restore = () => {
      input.setRawMode?.(false);
      input.removeListener("data", onData);
      if (previousEncoding) {
        input.setEncoding(previousEncoding);
      }
    };

    const onData = (chunk) => {
      const text = String(chunk);

      if (text === "\u0003") {
        restore();
        output.write("\n");
        reject(new Error("Setup cancelled."));
        return;
      }

      if (text === "\n" || text === "\r" || text === "\u0004") {
        restore();
        output.write("\n");
        resolve(value);
        return;
      }

      if (text === "\u007f" || text === "\b") {
        value = value.slice(0, -1);
        return;
      }

      if (text === "\u0015") {
        value = "";
        return;
      }

      if (text.charCodeAt(0) < 32) {
        return;
      }

      value += text;
    };

    input.on("data", onData);
  });
}

function printBootstrapNote(userId) {
  output.write(
    [
      "",
      "Migration 018 separates the admin role from admin level and permissions.",
      "This script never assigns a level. Only after the account mapping is",
      "approved, an operator maps this account in the SQL Editor, for example:",
      "",
      `  select public.admin_bootstrap_membership(p_user_id => '${userId}'::uuid, p_level => 'super_admin', p_note => '<approval note>');`,
      "",
      "Follow docs/admin-018-runbook.md before running it.",
      "",
    ].join("\n"),
  );
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
