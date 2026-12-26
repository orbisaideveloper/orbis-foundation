import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom";

const REQUIRE_SIGN_IN_LABEL = "Require sign-in when app reopens";

const FIRST_NAME_LABEL = "First name";
const CONFIRM_PASSWORD_LABEL = "Confirm password";
const REQUIRE_SIGN_IN_KEY = "orbis.publicAccounting.requireSignInOnOpen";
const SESSION_UNLOCKED_KEY = "orbis.publicAccounting.sessionUnlocked";

const EMAIL = "ajay@example.com";
const PHONE = "+919999999999";
const DISPLAY_NAME = "Ajay Saha";
const DISPLAY_ID = "ORB-U-12345678";
const CREATE_ACCOUNT = "Create account";
const ACCESS_TOKEN = "token-1";
const ACTIVE = "ACTIVE";
const REAL_PUBLIC_WORKSPACE = "real-public-accounting-workspace";

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key: string) {
      return values.get(String(key)) ?? null;
    },
    key(index: number) {
      return Array.from(values.keys())[index] ?? null;
    },
    removeItem(key: string) {
      values.delete(String(key));
    },
    setItem(key: string, value: string) {
      values.set(String(key), String(value));
    },
  };
}

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
}));

const apiMocks = vi.hoisted(() => ({
  createPublicLotteryAccountingClient: vi.fn(),
  getPublicAccount: vi.fn(),
  ensurePublicAccount: vi.fn(),
  getPublishedAccountingModel: vi.fn(),
  getPublicOrganizations: vi.fn(),
}));

vi.mock("../core/supabase/client", () => ({
  isSupabaseConfigured: true,
  supabase: { auth: authMocks },
}));

vi.mock("../admin/dashboard/sections/AccountingPublicView", () => ({
  AccountingPublicView: ({
    version,
    viewerName,
    publicUserMode,
    requireSignInOnOpen,
    onRequireSignInOnOpenChange,
  }: {
    version: { sequence: number };
    viewerName: string;
    publicUserMode: boolean;
    requireSignInOnOpen?: boolean;
    onRequireSignInOnOpenChange?: (enabled: boolean) => void;
  }) => (
    <div>
      <div data-testid={REAL_PUBLIC_WORKSPACE}>
        {viewerName} · Public v{version.sequence} · {publicUserMode ? "REAL" : "DEMO"}
      </div>
      {publicUserMode && onRequireSignInOnOpenChange && (
        <label>
          {REQUIRE_SIGN_IN_LABEL}
          <input
            type="checkbox"
            aria-label={REQUIRE_SIGN_IN_LABEL}
            checked={Boolean(requireSignInOnOpen)}
            onChange={(event) =>
              onRequireSignInOnOpenChange(event.target.checked)
            }
          />
        </label>
      )}
    </div>
  ),
}));

vi.mock(import("./publicAccountingApi"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ...apiMocks };
});

import PublicAccountingApp from "./PublicAccountingApp";
import { PublicAccountingApiError } from "./publicAccountingApi";

const session = {
  access_token: ACCESS_TOKEN,
  user: {
    id: "auth-user-1",
    email: EMAIL,
    phone: null,
    user_metadata: {
      firstName: "Ajay",
      lastName: "Saha",
      phone: PHONE,
    },
  },
} as any;

const account = {
  id: "account-1",
  firstName: "Ajay",
  lastName: "Saha",
  email: EMAIL,
  phone: PHONE,
  status: ACTIVE,
  identityLinkStatus: "LINKED",
  orbisIdentityId: "identity-1",
  orbisDisplayId: DISPLAY_ID,
  orbisLifecycle: "active",
  identityLinkReason: null,
};

const organization = {
  id: "org-1",
  name: DISPLAY_NAME,
  tdsRateBps: 200,
  userLedgerStorage: "CLOUD",
  status: ACTIVE,
};

const model = {
  slug: "orbis-accounting-ai",
  displayName: "ORBiS Accounting AI",
  category: "ACCOUNTING_AI",
  status: ACTIVE,
  publishedVersion: {
    sequence: 3,
    lifecycle: "PUBLISHED" as const,
    definition: {},
    publishedAt: "2026-09-13T00:00:00.000Z",
  },
};

beforeEach(() => {
  vi.clearAllMocks();

  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
  authMocks.getSession.mockResolvedValue({
    data: { session: null },
    error: null,
  });
  authMocks.onAuthStateChange.mockReturnValue({
    data: { subscription: { unsubscribe: vi.fn() } },
  });
  authMocks.signInWithPassword.mockResolvedValue({ error: null });
  authMocks.signUp.mockResolvedValue({ data: { session: null }, error: null });
  authMocks.signOut.mockResolvedValue({ error: null });
  apiMocks.createPublicLotteryAccountingClient.mockReturnValue({
    listOrganizations: vi.fn(),
    loadWorkspace: vi.fn(),
  });
  apiMocks.getPublicAccount.mockResolvedValue(account);
  apiMocks.ensurePublicAccount.mockResolvedValue({ account, organization });
  apiMocks.getPublishedAccountingModel.mockResolvedValue(model);
  apiMocks.getPublicOrganizations.mockResolvedValue([organization]);
});

describe("PublicAccountingApp", () => {
  it("shows public sign-in and the no-OTP create-account fields", async () => {
    render(<PublicAccountingApp />);

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: CREATE_ACCOUNT }));

    expect(screen.getByLabelText(FIRST_NAME_LABEL)).toBeVisible();
    expect(screen.getByLabelText("Last name")).toBeVisible();
    expect(screen.getByLabelText("Phone")).toBeVisible();
    expect(screen.getByLabelText(CONFIRM_PASSWORD_LABEL)).toBeVisible();
    expect(screen.getByText(/No OTP is required/i)).toBeVisible();
  });

  it("creates Supabase auth with durable profile metadata", async () => {
    render(<PublicAccountingApp />);
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.click(screen.getByRole("button", { name: CREATE_ACCOUNT }));

    fireEvent.change(screen.getByLabelText(FIRST_NAME_LABEL), {
      target: { value: "Ajay" },
    });
    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: "Saha" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: EMAIL },
    });
    fireEvent.change(screen.getByLabelText("Phone"), {
      target: { value: PHONE },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(CONFIRM_PASSWORD_LABEL), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: CREATE_ACCOUNT })[0]);

    await waitFor(() => expect(authMocks.signUp).toHaveBeenCalledTimes(1));
    expect(authMocks.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        email: EMAIL,
        password: "password123",
        options: expect.objectContaining({
          data: {
            firstName: "Ajay",
            lastName: "Saha",
            phone: PHONE,
          },
        }),
      }),
    );
    expect(await screen.findByText(/Account created/i)).toBeVisible();
  });

  it("restores an authenticated session and loads only the public workspace", async () => {
    authMocks.getSession.mockResolvedValue({
      data: { session },
      error: null,
    });

    render(<PublicAccountingApp />);

    expect(
      await screen.findByTestId(REAL_PUBLIC_WORKSPACE),
    ).toHaveTextContent(`${DISPLAY_NAME} · Public v3 · REAL`);
    expect(apiMocks.getPublicAccount).toHaveBeenCalledWith(ACCESS_TOKEN);
    expect(apiMocks.getPublishedAccountingModel).toHaveBeenCalledWith(ACCESS_TOKEN);
    expect(apiMocks.getPublicOrganizations).toHaveBeenCalledWith(ACCESS_TOKEN);
    expect(authMocks.signOut).not.toHaveBeenCalled();
  });

  it("opens the Accounting workspace while Central Identity is pending", async () => {
    authMocks.getSession.mockResolvedValue({
      data: { session },
      error: null,
    });
    apiMocks.getPublicAccount.mockResolvedValue({
      ...account,
      identityLinkStatus: "PENDING",
      orbisIdentityId: null,
      orbisDisplayId: null,
      orbisLifecycle: null,
    });
    apiMocks.getPublicOrganizations.mockResolvedValue([]);

    render(<PublicAccountingApp />);

    expect(
      await screen.findByTestId(REAL_PUBLIC_WORKSPACE),
    ).toHaveTextContent("Ajay Saha · Public v3 · REAL");
  });

  it("locks a reopened app without destroying the persisted Supabase session", async () => {
    window.localStorage.setItem(
      REQUIRE_SIGN_IN_KEY,
      "1",
    );
    authMocks.getSession.mockResolvedValue({
      data: { session },
      error: null,
    });

    render(<PublicAccountingApp />);

    expect(
      await screen.findByRole("heading", { name: "Unlock Accounting" }),
    ).toBeVisible();

    expect(authMocks.getSession).toHaveBeenCalledTimes(1);
    expect(authMocks.signOut).not.toHaveBeenCalled();
    expect(apiMocks.getPublicAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() =>
      expect(authMocks.signInWithPassword).toHaveBeenCalledWith({
        email: EMAIL,
        password: "password123",
      }),
    );

    expect(
      window.sessionStorage.getItem(
        SESSION_UNLOCKED_KEY,
      ),
    ).toBe("1");

    expect(
      await screen.findByTestId(REAL_PUBLIC_WORKSPACE),
    ).toBeVisible();
  });

  it("stores the optional app-lock preference without interrupting the current session", async () => {
    authMocks.getSession.mockResolvedValue({
      data: { session },
      error: null,
    });

    render(<PublicAccountingApp />);

    expect(
      await screen.findByTestId(REAL_PUBLIC_WORKSPACE),
    ).toBeVisible();

    fireEvent.click(
      screen.getByLabelText(REQUIRE_SIGN_IN_LABEL),
    );

    expect(
      window.localStorage.getItem(
        REQUIRE_SIGN_IN_KEY,
      ),
    ).toBe("1");
    expect(
      window.sessionStorage.getItem(
        SESSION_UNLOCKED_KEY,
      ),
    ).toBe("1");
  });

  it("opens the real public workspace without silently creating an organization", async () => {
    authMocks.getSession.mockResolvedValue({
      data: { session },
      error: null,
    });
    apiMocks.getPublicOrganizations.mockResolvedValueOnce([]);

    render(<PublicAccountingApp />);

    expect(
      await screen.findByTestId(REAL_PUBLIC_WORKSPACE),
    ).toBeVisible();
    expect(apiMocks.ensurePublicAccount).not.toHaveBeenCalled();
    expect(apiMocks.createPublicLotteryAccountingClient).toHaveBeenCalledWith(
      ACCESS_TOKEN,
    );
  });

  it("bootstraps a missing Foundation account from authenticated user metadata", async () => {
    authMocks.getSession.mockResolvedValue({
      data: { session },
      error: null,
    });
    apiMocks.getPublicAccount.mockResolvedValue(null);

    render(<PublicAccountingApp />);

    expect(
      await screen.findByTestId(REAL_PUBLIC_WORKSPACE),
    ).toBeVisible();
    expect(apiMocks.ensurePublicAccount).toHaveBeenCalledWith(ACCESS_TOKEN, {
      firstName: "Ajay",
      lastName: "Saha",
      email: EMAIL,
      phone: PHONE,
      phoneCountryCallingCode: null,
    });
  });
});

describe("PublicAccountingApp authentication and recovery boundaries", () => {
  it("shows invalid credentials and only loads the account once a session is verified", async () => {
    authMocks.signInWithPassword
      .mockResolvedValueOnce({ error: new Error("private provider failure") })
      .mockResolvedValueOnce({ data: { session }, error: null });
    render(<PublicAccountingApp />);
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: EMAIL } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Unable to sign in with those credentials.")).toBeVisible();
    expect(apiMocks.getPublicAccount).not.toHaveBeenCalled();
    expect(screen.queryByText("private provider failure")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByTestId(REAL_PUBLIC_WORKSPACE)).toBeVisible();
  });

  it.each(["returned", "rejected"])("handles a %s session restoration failure", async method => {
    if (method === "returned") authMocks.getSession.mockResolvedValue({ error: new Error("private error") });
    else authMocks.getSession.mockRejectedValue(new Error("private error"));
    render(<PublicAccountingApp />);
    expect(await screen.findByText("Unable to restore your session. Please try again.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(apiMocks.getPublicAccount).not.toHaveBeenCalled();
  });

  it("requires missing account metadata, preserves the authenticated email and supports a successful retry", async () => {
    const missingProfile = { ...session, user: { ...session.user, user_metadata: {} } };
    authMocks.getSession.mockResolvedValue({ data: { session: missingProfile }, error: null });
    apiMocks.getPublicAccount.mockResolvedValueOnce(null).mockResolvedValueOnce(account);
    apiMocks.ensurePublicAccount.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce({ account, organization });
    render(<PublicAccountingApp />);
    expect(await screen.findByRole("heading", { name: "Complete your Accounting profile" })).toBeVisible();
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Email")).toHaveValue(EMAIL);
    expect(apiMocks.ensurePublicAccount).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(FIRST_NAME_LABEL), { target: { value: "Ajay" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Saha" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: PHONE } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Unable to load your Accounting account right now.")).toBeVisible();
    expect(screen.queryByTestId(REAL_PUBLIC_WORKSPACE)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByTestId(REAL_PUBLIC_WORKSPACE)).toBeVisible();
    expect(apiMocks.ensurePublicAccount).toHaveBeenLastCalledWith(ACCESS_TOKEN, { firstName: "Ajay", lastName: "Saha", email: EMAIL, phone: PHONE });
  });

  it("does not render a stale workspace on a portal failure and retries without signing out", async () => {
    authMocks.getSession.mockResolvedValue({ data: { session }, error: null });
    apiMocks.getPublishedAccountingModel.mockRejectedValueOnce(new Error("private service details"));
    render(<PublicAccountingApp />);
    expect(await screen.findByRole("heading", { name: "Accounting unavailable" })).toBeVisible();
    expect(screen.queryByTestId(REAL_PUBLIC_WORKSPACE)).not.toBeInTheDocument();
    expect(screen.queryByText("private service details")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId(REAL_PUBLIC_WORKSPACE)).toBeVisible();
    expect(authMocks.signOut).not.toHaveBeenCalled();
  });

  it("does not unlock or load data after a wrong password, and can safely sign out", async () => {
    window.localStorage.setItem(REQUIRE_SIGN_IN_KEY, "1");
    authMocks.getSession.mockResolvedValue({ data: { session }, error: null });
    authMocks.signInWithPassword.mockResolvedValue({ error: new Error("wrong") });
    render(<PublicAccountingApp />);
    await screen.findByRole("heading", { name: "Unlock Accounting" });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("Unable to unlock with that password.")).toBeVisible();
    expect(apiMocks.getPublicAccount).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SESSION_UNLOCKED_KEY)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(authMocks.signOut).toHaveBeenCalledOnce();
  });

  it("shows an unpublished account summary instead of granting access to an absent model", async () => {
    authMocks.getSession.mockResolvedValue({ data: { session }, error: null });
    apiMocks.getPublishedAccountingModel.mockResolvedValue(null);
    apiMocks.getPublicOrganizations.mockResolvedValue([]);
    render(<PublicAccountingApp />);
    expect(await screen.findByText("Accounting is not published for public use yet.")).toBeVisible();
    expect(screen.getByText("Not available yet")).toBeVisible();
    expect(screen.queryByTestId(REAL_PUBLIC_WORKSPACE)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(authMocks.signOut).toHaveBeenCalledOnce();
  });
});

describe("PublicAccountingApp defensive authentication errors", () => {
  it.each([
    [401, "SESSION_EXPIRED", "Your session expired. Please sign in again."],
    [503, "ACCOUNTING_MODEL_UNAVAILABLE", "The published Accounting model is temporarily unavailable."],
    [503, "FOUNDATION_ACCOUNT_UNAVAILABLE", "Your Accounting account could not be prepared."],
  ] as const)("classifies a %s %s response without showing customer data", async (status, code, message) => {
    authMocks.getSession.mockResolvedValue({ data: { session }, error: null });
    apiMocks.getPublicAccount.mockRejectedValue(new PublicAccountingApiError(status, code));
    render(<PublicAccountingApp />);
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByTestId(REAL_PUBLIC_WORKSPACE)).not.toBeInTheDocument();
  });

  it("blocks programmatic invalid sign-up submission before sending credentials and handles a rejected signup", async () => {
    authMocks.signUp.mockResolvedValueOnce({ error: new Error("private") })
      .mockResolvedValueOnce({ data: { session }, error: null });
    render(<PublicAccountingApp />);
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.submit(screen.getByLabelText("Email").closest("form")!);
    expect(await screen.findByText("Email and password are required.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: CREATE_ACCOUNT }));
    const formElement = screen.getByLabelText("Email").closest("form")!;
    const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    change("Email", EMAIL); change("Password", "short"); change(CONFIRM_PASSWORD_LABEL, "wrong");
    fireEvent.submit(formElement);
    expect(await screen.findByText("First name, last name and phone are required.")).toBeVisible();
    change(FIRST_NAME_LABEL, "Ajay"); change("Last name", "Saha"); change("Phone", PHONE);
    fireEvent.submit(formElement);
    expect(await screen.findByText("Passwords do not match.")).toBeVisible();
    change(CONFIRM_PASSWORD_LABEL, "short");
    fireEvent.submit(formElement);
    expect(await screen.findByText("Use a password with at least 8 characters.")).toBeVisible();
    expect(authMocks.signUp).not.toHaveBeenCalled();
    change("Password", "password123"); change(CONFIRM_PASSWORD_LABEL, "password123");
    fireEvent.submit(formElement);
    expect(await screen.findByText("Unable to create the account. Check the details and try again.")).toBeVisible();
    fireEvent.submit(formElement);
    expect(await screen.findByTestId(REAL_PUBLIC_WORKSPACE)).toBeVisible();
    expect(authMocks.signUp).toHaveBeenCalledTimes(2);
  });

  it("reacts to authenticated sign-out after session restoration", async () => {
    authMocks.getSession.mockResolvedValue({ data: { session }, error: null });
    render(<PublicAccountingApp />);
    expect(await screen.findByTestId(REAL_PUBLIC_WORKSPACE)).toBeVisible();
    const onAuth = authMocks.onAuthStateChange.mock.calls[0][0];
    await act(async () => { onAuth("SIGNED_OUT", null); });
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(screen.queryByTestId(REAL_PUBLIC_WORKSPACE)).not.toBeInTheDocument();
  });
});
