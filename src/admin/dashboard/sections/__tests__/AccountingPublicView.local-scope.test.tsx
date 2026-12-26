import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  LotteryAccountingClient,
  LotteryAccountingReadClient,
} from "../../../models/lotteryAccountingClient";
import type { ManagedProductModelVersion } from "../../../models/types";

const PUBLIC_MENU_LABEL = "Accounting public menu";

const capturedWorkspace = vi.hoisted(() => ({
  api: null as LotteryAccountingClient | null,
}));

vi.mock("../LotteryAccountingWorkspace", () => ({
  LotteryAccountingWorkspace: ({
    api,
    localScope,
  }: {
    api: LotteryAccountingClient;
    localScope?: { ownerKind?: string; ownerId?: string };
  }) => {
    capturedWorkspace.api = api;
    return (
      <div data-testid="captured-local-scope">
        {localScope?.ownerKind}:{localScope?.ownerId}
      </div>
    );
  },
}));

import { AccountingPublicView } from "../AccountingPublicView";

const version = { sequence: 2 } as ManagedProductModelVersion;

describe("AccountingPublicView local data scope", () => {
  it.each(["PREVIEW", "LIVE"] as const)(
    "keeps %s inspection reads and local writes inside the isolated Admin demo boundary",
    async (mode) => {
      const demoApi: LotteryAccountingReadClient = {
        listOrganizations: vi.fn().mockResolvedValue([]),
        loadWorkspace: vi.fn(),
      };

      render(
        <AccountingPublicView
          mode={mode}
          version={version}
          demoApi={demoApi}
          onBack={vi.fn()}
        />,
      );

      expect(screen.getByTestId("captured-local-scope")).toHaveTextContent(
        "ADMIN_DEMO:accounting-demo",
      );

      expect(capturedWorkspace.api).not.toBeNull();
      await capturedWorkspace.api!.listOrganizations();
      expect(demoApi.listOrganizations).toHaveBeenCalledTimes(1);
      await expect(
        capturedWorkspace.api!.previewSale({ organizationId: "real-org" }),
      ).rejects.toThrow();
      expect(
        screen.getByRole("button", { name: "Back to ORBIS Accounting" }),
      ).toBeInTheDocument();
    },
  );
  it("uses a PUBLIC_USER local partition and the writable authenticated public client", async () => {
    const publicReadApi: LotteryAccountingReadClient = {
      listOrganizations: vi.fn().mockResolvedValue([]),
      loadWorkspace: vi.fn(),
    };
    const createParty = vi.fn().mockResolvedValue(undefined);
    const publicApi = {
      ...publicReadApi,
      createParty,
    } as unknown as LotteryAccountingClient;

    render(
      <AccountingPublicView
        mode="LIVE"
        version={version}
        demoApi={publicReadApi}
        publicApi={publicApi}
        onBack={vi.fn()}
        backLabel="Sign out"
        localScope={{ ownerKind: "PUBLIC_USER", ownerId: "account-1" }}
        publicUserMode
      />,
    );

    expect(screen.getByTestId("captured-local-scope")).toHaveTextContent(
      "PUBLIC_USER:account-1",
    );
    expect(
      screen.getByRole("region", { name: "Public Accounting" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();

    await capturedWorkspace.api!.createParty({
      organizationId: "org-1",
      partyType: "SELLER",
      name: "Seller One",
    });
    expect(createParty).toHaveBeenCalledTimes(1);
  });

  it("opens an accessible native drawer and closes from its overlay or keyboard", () => {
    const demoApi: LotteryAccountingReadClient = {
      listOrganizations: vi.fn().mockResolvedValue([]), loadWorkspace: vi.fn(),
    };
    render(<AccountingPublicView mode="PREVIEW" version={version} demoApi={demoApi} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open public menu" }));
    const dialog = screen.getByRole("dialog", { name: PUBLIC_MENU_LABEL });
    expect(dialog.tagName).toBe("DIALOG");
    expect(dialog).toHaveAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: "Close public menu overlay" }));
    expect(screen.queryByRole("dialog", { name: PUBLIC_MENU_LABEL })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open public menu" }));
    fireEvent.keyDown(within(screen.getByRole("dialog", { name: PUBLIC_MENU_LABEL }))
      .getByRole("button", { name: "Close public menu", exact: true }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: PUBLIC_MENU_LABEL })).not.toBeInTheDocument();
  });

});
