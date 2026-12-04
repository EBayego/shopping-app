import { useRef, useState } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppButton } from "../../components/app-button";
import { AppInput } from "../../components/app-input";
import { Screen } from "../../components/screen";
import { getErrorMessage } from "../../lib/errors";
import { createOperationId } from "../../lib/operation-id";
import { spacing, type ThemeColors } from "../../lib/theme";
import { useOfflineSync } from "../../offline/offline-sync-provider";
import { formatShoppingIntent } from "../groups/intent-formatting";
import { useThemedStyles } from "../theme/theme-context";
import {
  useShoppingTemplateMutation,
  useShoppingTemplatesQuery,
} from "./queries";
import type { TemplateMutation } from "./types";
import { usePremium } from "../premium/premium-context";
import { PremiumAccessNotice } from "../premium/premium-notice";

export function ShoppingTemplatesModal({
  groupId,
  listId,
  listName,
  itemCount,
  onClose,
}: {
  groupId: string;
  listId: string | null;
  listName: string;
  itemCount: number;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const sync = useOfflineSync();
  const { status: premium } = usePremium();
  const premiumLocked =
    premium?.enforcementEnabled === true && !premium.canUseTemplates;
  const templates = useShoppingTemplatesQuery(groupId);
  const mutation = useShoppingTemplateMutation(groupId);
  const [name, setName] = useState(listName);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const [confirmation, setConfirmation] = useState<"apply" | "delete" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const running = useRef(false);
  const retry = useRef<{ key: string; operationId: string } | null>(null);
  const selected = templates.data?.find(
    (template) => template.id === selectedId,
  );
  const ready =
    sync.isOnline &&
    !sync.isSyncing &&
    sync.pendingCount === 0 &&
    sync.conflictCount === 0;
  const disabled = !ready || mutation.isPending;

  const run = async (
    input: Omit<TemplateMutation, "operationId" | "groupId">,
    success: string,
  ): Promise<void> => {
    if (
      running.current ||
      !ready ||
      (premiumLocked && (input.action === "save" || input.action === "apply"))
    )
      return;
    running.current = true;
    setError(null);
    setNotice(null);
    const key = JSON.stringify(input);
    // An ambiguous network failure can safely be retried without appending twice.
    if (retry.current?.key !== key)
      retry.current = { key, operationId: createOperationId() };
    try {
      await mutation.mutateAsync({
        ...input,
        operationId: retry.current.operationId,
      });
      retry.current = null;
      setConfirmation(null);
      setNotice(success);
      if (input.action === "delete") setSelectedId(null);
    } catch (failure) {
      setError(getErrorMessage(failure));
    } finally {
      running.current = false;
    }
  };
  const close = () => {
    if (!running.current) onClose();
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <SafeAreaProvider>
        <Screen safeAreaEdges={["top", "bottom", "left", "right"]}>
          <Text accessibilityRole="header" style={styles.title}>
            Plantillas de compra
          </Text>
          <AppButton
            tone="secondary"
            onPress={close}
            disabled={mutation.isPending}
          >
            Cerrar
          </AppButton>
          <Text style={styles.hint}>
            Compartidas con tu grupo. Guarda una compra habitual y vuelve a
            añadirla cuando la necesites.
          </Text>
          <PremiumAccessNotice feature="shopping_templates" />
          {!ready ? (
            <Text style={styles.hint}>
              Conéctate y sincroniza los cambios para guardar o utilizar
              plantillas.
            </Text>
          ) : null}
          {notice ? (
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              {notice}
            </Text>
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          {listId ? (
            <View style={styles.card}>
              <Text style={styles.heading}>Guardar lista actual</Text>
              <Text style={styles.hint}>
                Se copiarán los {itemCount} productos de «{listName}», incluidos
                los marcados. La plantilla será independiente de esta lista.
              </Text>
              <AppInput
                label="Nombre de la plantilla"
                value={name}
                onChangeText={setName}
                maxLength={80}
                editable={!mutation.isPending}
              />
              <AppButton
                disabled={
                  disabled ||
                  premiumLocked ||
                  itemCount === 0 ||
                  itemCount > 500 ||
                  !name.trim()
                }
                loading={mutation.isPending && selectedId === null}
                onPress={() =>
                  void run(
                    {
                      action: "save",
                      shoppingListId: listId,
                      name: name.trim(),
                    },
                    "Plantilla guardada para el grupo.",
                  )
                }
              >
                Guardar como plantilla
              </AppButton>
              {itemCount === 0 ? (
                <Text style={styles.hint}>
                  Añade productos a la lista para guardar una plantilla.
                </Text>
              ) : null}
              {itemCount > 500 ? (
                <Text style={styles.hint}>
                  Las plantillas admiten hasta 500 productos.
                </Text>
              ) : null}
            </View>
          ) : null}
          <Text style={styles.heading}>Plantillas del grupo</Text>
          {templates.isLoading ? (
            <Text style={styles.hint}>Cargando plantillas…</Text>
          ) : null}
          {templates.isError ? (
            <View style={styles.card}>
              <Text accessibilityRole="alert" style={styles.error}>
                {getErrorMessage(templates.error)}
              </Text>
              <AppButton
                tone="secondary"
                disabled={!sync.isOnline || mutation.isPending}
                onPress={() => void templates.refetch()}
              >
                Reintentar carga
              </AppButton>
            </View>
          ) : null}
          {templates.data?.length === 0 ? (
            <Text style={styles.hint}>
              Todavía no hay plantillas. Guarda tu primera compra habitual desde
              una lista.
            </Text>
          ) : null}
          {templates.data?.map((template) => (
            <AppButton
              key={template.id}
              tone="secondary"
              disabled={mutation.isPending}
              accessibilityLabel={`Ver plantilla ${template.name}`}
              onPress={() => {
                setSelectedId(template.id);
                setRename(template.name);
                setConfirmation(null);
                setError(null);
                setNotice(null);
              }}
            >
              {template.name} · {template.items.length} productos
            </AppButton>
          ))}
          {selected ? (
            <View style={styles.card}>
              <Text accessibilityRole="header" style={styles.heading}>
                {selected.name}
              </Text>
              {selected.items.map((item, index) => {
                const display = formatShoppingIntent(item);
                return (
                  <Text key={index} style={styles.text}>
                    {display.quantity} {display.unit ?? ""} · {display.title}
                  </Text>
                );
              })}
              <Text style={styles.hint}>
                Se conservan cantidades, formatos, marcas y variantes. Podrás
                volver a enlazar los productos a supermercados.
              </Text>
              <AppButton
                disabled={disabled || premiumLocked || !listId}
                onPress={() => {
                  setConfirmation("apply");
                  setNotice(null);
                }}
              >
                Añadir a la lista actual
              </AppButton>
              {!listId ? (
                <Text style={styles.hint}>
                  Necesitas una lista en este grupo para añadir los productos.
                </Text>
              ) : null}
              {confirmation === "apply" && listId ? (
                <View style={styles.card}>
                  <Text style={styles.text}>
                    Se añadirán {selected.items.length} productos pendientes a «
                    {listName}». Los productos actuales se conservarán; si
                    alguno ya existe, se añadirá otra vez.
                  </Text>
                  <AppButton
                    disabled={disabled || premiumLocked}
                    loading={mutation.isPending}
                    onPress={() =>
                      void run(
                        {
                          action: "apply",
                          templateId: selected.id,
                          shoppingListId: listId,
                        },
                        `Se han añadido ${selected.items.length} productos a «${listName}».`,
                      )
                    }
                  >
                    Confirmar y añadir productos
                  </AppButton>
                  <AppButton
                    tone="secondary"
                    disabled={mutation.isPending}
                    onPress={() => setConfirmation(null)}
                  >
                    Cancelar
                  </AppButton>
                </View>
              ) : null}
              <AppInput
                label="Nuevo nombre de la plantilla"
                value={rename}
                onChangeText={setRename}
                maxLength={80}
                editable={!mutation.isPending}
              />
              <AppButton
                tone="secondary"
                disabled={
                  disabled || !rename.trim() || rename.trim() === selected.name
                }
                onPress={() =>
                  void run(
                    {
                      action: "rename",
                      templateId: selected.id,
                      name: rename.trim(),
                    },
                    "Nombre de la plantilla actualizado.",
                  )
                }
              >
                Guardar nombre
              </AppButton>
              <AppButton
                tone="danger"
                disabled={disabled}
                onPress={() => {
                  setConfirmation("delete");
                  setNotice(null);
                }}
              >
                Eliminar plantilla
              </AppButton>
              {confirmation === "delete" ? (
                <View style={styles.card}>
                  <Text style={styles.text}>
                    ¿Eliminar «{selected.name}» para todo el grupo? Las listas
                    creadas con ella se conservarán.
                  </Text>
                  <AppButton
                    tone="danger"
                    disabled={disabled}
                    loading={mutation.isPending}
                    onPress={() =>
                      void run(
                        { action: "delete", templateId: selected.id },
                        "Plantilla eliminada.",
                      )
                    }
                  >
                    Confirmar eliminación
                  </AppButton>
                  <AppButton
                    tone="secondary"
                    disabled={mutation.isPending}
                    onPress={() => setConfirmation(null)}
                  >
                    Cancelar
                  </AppButton>
                </View>
              ) : null}
            </View>
          ) : null}
        </Screen>
      </SafeAreaProvider>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    title: { color: colors.text, fontSize: 24, fontWeight: "700" },
    heading: { color: colors.text, fontSize: 18, fontWeight: "700" },
    text: { color: colors.text, lineHeight: 22 },
    hint: { color: colors.muted, lineHeight: 21 },
    error: { color: colors.danger },
    card: {
      padding: spacing.md,
      gap: spacing.sm,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      backgroundColor: colors.surface,
    },
  });
