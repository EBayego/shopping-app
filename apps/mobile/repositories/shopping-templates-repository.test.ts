import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseClient } from "../services/supabase";
import {
  listShoppingTemplates,
  mutateShoppingTemplate,
} from "./shopping-templates-repository";

vi.mock("../services/supabase", () => ({ getSupabaseClient: vi.fn() }));
const rpc = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as unknown as ReturnType<
    typeof getSupabaseClient
  >);
  rpc.mockResolvedValue({ data: { added: 2 }, error: null });
});

describe("shopping template repository", () => {
  it("loads only the requested group and forwards cancellation", async () => {
    const rows = [
      {
        id: "template",
        group_id: "group",
        name: "Semanal",
        items: [{ raw_text: "Pan" }],
      },
    ];
    const abortSignal = vi.fn().mockResolvedValue({ data: rows, error: null });
    const order = vi.fn().mockReturnValue({ abortSignal });
    const eq = vi.fn().mockReturnValue({ order });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(getSupabaseClient).mockReturnValue({
      from,
    } as unknown as ReturnType<typeof getSupabaseClient>);
    const signal = new AbortController().signal;
    await expect(listShoppingTemplates("group", signal)).resolves.toEqual([
      {
        id: "template",
        groupId: "group",
        name: "Semanal",
        items: rows[0]!.items,
      },
    ]);
    expect(from).toHaveBeenCalledWith("shopping_templates");
    expect(eq).toHaveBeenCalledWith("group_id", "group");
    expect(abortSignal).toHaveBeenCalledWith(signal);
  });

  it("saves a server snapshot rather than uploading client item data", async () => {
    await mutateShoppingTemplate({
      operationId: "op",
      groupId: "group",
      action: "save",
      shoppingListId: "list",
      name: " Semanal ",
    });
    expect(rpc).toHaveBeenCalledWith("manage_shopping_template", {
      operation_id: "op",
      group_id: "group",
      action: "save",
      shopping_list_id: "list",
      template_name: "Semanal",
    });
  });

  it("applies atomically with the supplied operation ID", async () => {
    await mutateShoppingTemplate({
      operationId: "retry-id",
      groupId: "group",
      action: "apply",
      templateId: "template",
      shoppingListId: "list",
    });
    expect(rpc).toHaveBeenCalledWith("manage_shopping_template", {
      operation_id: "retry-id",
      group_id: "group",
      action: "apply",
      template_id: "template",
      shopping_list_id: "list",
    });
  });

  it.each(["", "   ", "a".repeat(81)])(
    "rejects invalid name %j without contacting the server",
    async (name) => {
      await expect(
        mutateShoppingTemplate({
          operationId: "op",
          groupId: "group",
          action: "rename",
          templateId: "template",
          name,
        }),
      ).rejects.toThrow("entre 1 y 80");
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("propagates permission and missing migration errors", async () => {
    const error = new Error("No tienes acceso");
    rpc.mockResolvedValueOnce({ data: null, error });
    await expect(
      mutateShoppingTemplate({
        operationId: "op",
        groupId: "group",
        action: "delete",
        templateId: "template",
      }),
    ).rejects.toBe(error);
  });
});
