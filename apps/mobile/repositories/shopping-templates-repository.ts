import type { Database } from "@shopping-app/database";
import { getSupabaseClient } from "../services/supabase";
import { queryClient } from "../lib/query-client";
import type {
  ShoppingTemplate,
  ShoppingTemplateItem,
  TemplateMutation,
} from "../features/templates/types";

type TemplateRow = Database["public"]["Tables"]["shopping_templates"]["Row"];

function readTemplate(row: TemplateRow): ShoppingTemplate {
  // The RPC is the only writer and snapshots this exact set of intent fields.
  if (!Array.isArray(row.items)) throw new Error("La plantilla no es válida.");
  return {
    id: row.id,
    groupId: row.group_id,
    name: row.name,
    items: row.items as unknown as ShoppingTemplateItem[],
  };
}

export async function listShoppingTemplates(
  groupId: string,
  signal?: AbortSignal,
): Promise<ShoppingTemplate[]> {
  let query = getSupabaseClient()
    .from("shopping_templates")
    .select("*")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw error;
  return data.map(readTemplate);
}

export async function mutateShoppingTemplate(
  input: TemplateMutation,
): Promise<void> {
  const name = input.name?.trim();
  if (
    (input.action === "save" || input.action === "rename") &&
    (!name || name.length > 80)
  )
    throw new Error("El nombre debe tener entre 1 y 80 caracteres.");
  const { error } = await getSupabaseClient().rpc("manage_shopping_template", {
    operation_id: input.operationId,
    action: input.action,
    group_id: input.groupId,
    ...(input.templateId === undefined
      ? {}
      : { template_id: input.templateId }),
    ...(input.shoppingListId === undefined
      ? {}
      : { shopping_list_id: input.shoppingListId }),
    ...(name === undefined ? {} : { template_name: name }),
  });
  if (error) {
    void queryClient.invalidateQueries({ queryKey: ["premium"] });
    throw error;
  }
}
