import type { ShoppingIntent } from "../groups/types";

export type ShoppingTemplateItem = Pick<
  ShoppingIntent,
  | "raw_text"
  | "normalized_name"
  | "requested_quantity"
  | "requested_unit"
  | "package_count"
  | "package_size"
  | "package_unit"
  | "package_type"
  | "total_amount"
  | "brand_preference"
  | "variant"
  | "product_concept_id"
>;

export interface ShoppingTemplate {
  id: string;
  groupId: string;
  name: string;
  items: readonly ShoppingTemplateItem[];
}

export interface TemplateMutation {
  operationId: string;
  groupId: string;
  action: "save" | "apply" | "rename" | "delete";
  templateId?: string;
  shoppingListId?: string;
  name?: string;
}
