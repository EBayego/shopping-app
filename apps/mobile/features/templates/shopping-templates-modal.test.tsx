import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppButton } from "../../components/app-button";
import { AppInput } from "../../components/app-input";
import { ShoppingTemplatesModal } from "./shopping-templates-modal";
import type { ShoppingTemplate } from "./types";
import { PremiumContext } from "../premium/premium-context";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
const { state, mutateAsync } = vi.hoisted(() => ({
  state: { online: true, pending: 0, syncing: false, busy: false },
  mutateAsync: vi.fn(),
}));
vi.mock("react-native", () => ({
  Modal: "Modal",
  Text: "Text",
  View: "View",
  TextInput: "TextInput",
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../../components/screen", () => ({
  Screen: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../../offline/offline-sync-provider", () => ({
  useOfflineSync: () => ({
    isOnline: state.online,
    isSyncing: state.syncing,
    pendingCount: state.pending,
    conflictCount: 0,
  }),
}));
vi.mock("../../lib/operation-id", () => ({
  createOperationId: vi.fn(() => "stable-operation"),
}));
const template: ShoppingTemplate = {
  id: "template",
  groupId: "group",
  name: "Semanal",
  items: [
    {
      raw_text: "Dos botellas de agua",
      normalized_name: "agua",
      requested_quantity: 2,
      requested_unit: "unit",
      package_count: 2,
      package_size: 1.5,
      package_unit: "l",
      package_type: "bottle",
      total_amount: 3,
      brand_preference: "Solán",
      variant: "sin gas",
      product_concept_id: null,
    },
  ],
};
vi.mock("./queries", () => ({
  useShoppingTemplatesQuery: () => ({
    data: [template],
    isLoading: false,
    isError: false,
  }),
  useShoppingTemplateMutation: () => ({ mutateAsync, isPending: state.busy }),
}));

let renderer: ReactTestRenderer;
function button(label: string) {
  const result = renderer.root
    .findAllByType(AppButton)
    .find((node) => node.props.children === label);
  if (!result) throw new Error(`Button not found: ${label}`);
  return result;
}
async function press(label: string) {
  await act(async () => {
    await (button(label).props.onPress as () => Promise<void>)();
  });
}
async function selectTemplate() {
  await act(() => {
    (
      renderer.root.findByProps({ accessibilityLabel: "Ver plantilla Semanal" })
        .props.onPress as () => void
    )();
  });
}
beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(state, {
    online: true,
    pending: 0,
    syncing: false,
    busy: false,
  });
  mutateAsync.mockResolvedValue(undefined);
  await act(() => {
    renderer = create(
      <ShoppingTemplatesModal
        groupId="group"
        listId="list"
        listName="Mi compra"
        itemCount={2}
        onClose={vi.fn()}
      />,
    );
  });
});
afterEach(async () => {
  await act(() => renderer.unmount());
});

describe("shopping templates", () => {
  it("saves the current list with a trimmed name", async () => {
    await act(() => {
      (
        renderer.root.findAllByType(AppInput)[0]!.props.onChangeText as (
          value: string,
        ) => void
      )(" Semanal ");
    });
    await press("Guardar como plantilla");
    expect(mutateAsync).toHaveBeenCalledWith({
      operationId: "stable-operation",
      action: "save",
      shoppingListId: "list",
      name: "Semanal",
    });
  });

  it("shows a preview and requires confirmation before appending", async () => {
    await selectTemplate();
    expect(JSON.stringify(renderer.toJSON())).toContain("Solán");
    await press("Añadir a la lista actual");
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain("se añadirá otra vez");
    await press("Confirmar y añadir productos");
    expect(mutateAsync).toHaveBeenCalledWith({
      operationId: "stable-operation",
      action: "apply",
      templateId: "template",
      shoppingListId: "list",
    });
  });

  it("retries failed applications using the same operation ID", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("Network request failed"));
    await selectTemplate();
    await press("Añadir a la lista actual");
    await press("Confirmar y añadir productos");
    expect(JSON.stringify(renderer.toJSON())).toContain("Comprueba la red");
    await press("Confirmar y añadir productos");
    expect(mutateAsync).toHaveBeenCalledTimes(2);
    expect(mutateAsync.mock.calls[0]).toEqual(mutateAsync.mock.calls[1]);
  });

  it.each(["offline", "pending"])(
    "disables remote operations while %s",
    async (mode) => {
      state.online = mode !== "offline";
      state.pending = mode === "pending" ? 1 : 0;
      await act(() =>
        renderer.update(
          <ShoppingTemplatesModal
            groupId="group"
            listId="list"
            listName="Mi compra"
            itemCount={2}
            onClose={vi.fn()}
          />,
        ),
      );
      expect(button("Guardar como plantilla").props.disabled).toBe(true);
      await selectTemplate();
      expect(button("Añadir a la lista actual").props.disabled).toBe(true);
    },
  );

  it("renames a selected template and confirms deletion separately", async () => {
    await selectTemplate();
    await act(() => {
      (
        renderer.root.findAllByType(AppInput)[1]!.props.onChangeText as (
          value: string,
        ) => void
      )("Otra compra");
    });
    await press("Guardar nombre");
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "rename",
        templateId: "template",
        name: "Otra compra",
      }),
    );
    mutateAsync.mockClear();
    await press("Eliminar plantilla");
    expect(mutateAsync).not.toHaveBeenCalled();
    await press("Confirmar eliminación");
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ action: "delete", templateId: "template" }),
    );
  });

  it("allows browsing when there is no destination list", async () => {
    await act(() =>
      renderer.update(
        <ShoppingTemplatesModal
          groupId="group"
          listId={null}
          listName=""
          itemCount={0}
          onClose={vi.fn()}
        />,
      ),
    );
    await selectTemplate();
    expect(button("Añadir a la lista actual").props.disabled).toBe(true);
    expect(renderer.root.findAllByType(AppInput)).toHaveLength(1);
  });

  it("prevents double taps from submitting the same purchase twice", async () => {
    let finish: (() => void) | undefined;
    mutateAsync.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    await selectTemplate();
    await press("Añadir a la lista actual");
    await act(async () => {
      const confirm = button("Confirmar y añadir productos").props
        .onPress as () => void;
      confirm();
      confirm();
      expect(mutateAsync).toHaveBeenCalledTimes(1);
      finish!();
      await Promise.resolve();
    });
  });

  it("does not offer to save an empty list", async () => {
    await act(() =>
      renderer.update(
        <ShoppingTemplatesModal
          groupId="group"
          listId="list"
          listName="Vacía"
          itemCount={0}
          onClose={vi.fn()}
        />,
      ),
    );
    expect(button("Guardar como plantilla").props.disabled).toBe(true);
  });
  it("locks premium actions but keeps saved templates readable and manageable", async () => {
    await act(() =>
      renderer.update(
        <PremiumContext.Provider
          value={{
            status: {
              actorId: "user",
              enforcementEnabled: true,
              policyVersion: 2,
              active: false,
              accountLinked: true,
              canUseAi: false,
              canUseTemplates: false,
              aiMonthlyLimit: 50,
              aiRemaining: 50,
              periodEnd: null,
              hasSubscription: false,
              verificationRequired: false,
            },
            error: null,
            isLoading: false,
            billingBusy: false,
            setBillingBusy: vi.fn(),
            refresh: vi.fn(),
          }}
        >
          <ShoppingTemplatesModal
            groupId="group"
            listId="list"
            listName="Mi compra"
            itemCount={2}
            onClose={vi.fn()}
          />
        </PremiumContext.Provider>,
      ),
    );
    expect(button("Guardar como plantilla").props.disabled).toBe(true);
    await selectTemplate();
    expect(button("Añadir a la lista actual").props.disabled).toBe(true);
    expect(button("Eliminar plantilla").props.disabled).toBe(false);
    expect(JSON.stringify(renderer.toJSON())).toContain("Solán");
  });
});
