import type {
  ShoppingIntentDraft,
  ShoppingIntentUnit,
  ShoppingPackageType,
} from "@shopping-app/voice-parser";
import {
  calculateIntentTotal,
  PACKAGE_TYPES,
} from "@shopping-app/voice-parser";
import { StyleSheet, Text, View } from "react-native";

import { AppInput } from "../../components/app-input";
import { spacing, type ThemeColors } from "../../lib/theme";
import { useThemedStyles } from "../theme/theme-context";

export interface ShoppingIntentFieldValues {
  product: string;
  variant: string;
  brandPreference: string;
  requestedQuantity: string;
  requestedUnit: string;
  packageCount: string;
  packageSize: string;
  packageUnit: string;
  packageType: string;
}

interface ShoppingIntentFieldsProps {
  autoFocus?: boolean;
  onChange: (patch: Partial<ShoppingIntentFieldValues>) => void;
  showEmptyOptionalFields?: boolean;
  values: ShoppingIntentFieldValues;
}

const VALID_UNITS = new Set<ShoppingIntentUnit>([
  "g",
  "kg",
  "ml",
  "cl",
  "l",
  "unit",
  "bottle",
  "can",
  "pack",
]);

const UNIT_ALIASES: Readonly<Record<string, ShoppingIntentUnit>> = {
  ud: "unit",
  "ud.": "unit",
  unidad: "unit",
  unidades: "unit",
  botella: "bottle",
  botellas: "bottle",
  lata: "can",
  latas: "can",
  paquete: "pack",
  paquetes: "pack",
};

export function ShoppingIntentFields({
  autoFocus = false,
  onChange,
  showEmptyOptionalFields = false,
  values,
}: ShoppingIntentFieldsProps) {
  const styles = useThemedStyles(createStyles);
  const showPackaging =
    showEmptyOptionalFields ||
    Boolean(
      values.packageCount ||
      values.packageSize ||
      values.packageUnit ||
      values.packageType,
    );

  return (
    <View style={styles.fields}>
      <AppInput
        autoFocus={autoFocus}
        label="Producto"
        onChangeText={(product) => onChange({ product })}
        value={values.product}
      />
      {showEmptyOptionalFields || values.variant.trim() ? (
        <AppInput
          label="Variante"
          onChangeText={(variant) => onChange({ variant })}
          placeholder="Ej. semidesnatada"
          value={values.variant}
        />
      ) : null}
      {showEmptyOptionalFields || values.brandPreference.trim() ? (
        <AppInput
          label="Marca"
          onChangeText={(brandPreference) => onChange({ brandPreference })}
          placeholder="Opcional"
          value={values.brandPreference}
        />
      ) : null}
      <View style={styles.fieldRow}>
        <AppInput
          containerStyle={styles.numberField}
          keyboardType="decimal-pad"
          label="Cantidad"
          onChangeText={(requestedQuantity) => onChange({ requestedQuantity })}
          placeholder="Ej. 2"
          value={values.requestedQuantity}
        />
        {showEmptyOptionalFields || shouldShowUnit(values.requestedUnit) ? (
          <AppInput
            containerStyle={styles.unitField}
            autoCapitalize="none"
            label="Unidad"
            onChangeText={(requestedUnit) => onChange({ requestedUnit })}
            placeholder="ud, kg, g, l o ml"
            value={values.requestedUnit}
          />
        ) : null}
      </View>
      {showPackaging ? (
        <View style={styles.packageBox}>
          <Text style={styles.label}>Formato del envase</Text>
          <AppInput
            label="Tipo de envase"
            placeholder="Botella, lata, brik, bolsa…"
            value={values.packageType}
            onChangeText={(packageType) => onChange({ packageType })}
          />
          <View style={styles.fieldRow}>
            <AppInput
              containerStyle={styles.numberField}
              keyboardType="number-pad"
              label="Envases"
              onChangeText={(packageCount) => onChange({ packageCount })}
              placeholder="Ej. 2"
              value={values.packageCount}
            />
            <AppInput
              containerStyle={styles.numberField}
              keyboardType="decimal-pad"
              label="Tamaño"
              onChangeText={(packageSize) => onChange({ packageSize })}
              placeholder="Ej. 500"
              value={values.packageSize}
            />
            {showEmptyOptionalFields || shouldShowUnit(values.packageUnit) ? (
              <AppInput
                containerStyle={styles.unitField}
                autoCapitalize="none"
                label="Unidad envase"
                onChangeText={(packageUnit) => onChange({ packageUnit })}
                placeholder="kg, g, l o ml"
                value={values.packageUnit}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function draftToFieldValues(
  draft: ShoppingIntentDraft,
): ShoppingIntentFieldValues {
  return {
    product: capitalizeFirst(draft.product ?? ""),
    variant: draft.variant ?? "",
    brandPreference: draft.brandPreference ?? "",
    requestedQuantity: numberText(draft.requestedQuantity),
    requestedUnit: unitText(draft.requestedUnit),
    packageCount: numberText(draft.packageCount),
    packageSize: numberText(draft.packageSize),
    packageUnit: unitText(draft.packageUnit),
    packageType:
      draft.packageType === undefined ? "" : PACKAGE_LABELS[draft.packageType],
  };
}

export function fieldValuesToDraft(
  values: ShoppingIntentFieldValues,
  source: Pick<
    ShoppingIntentDraft,
    "confidence" | "rawText" | "source" | "needsReview" | "reviewReason"
  >,
): ShoppingIntentDraft {
  const product = values.product.trim();
  if (!product) {
    throw new TypeError("El producto no puede estar vacío.");
  }
  const requestedQuantity = optionalPositiveNumber(
    values.requestedQuantity,
    "cantidad",
  );
  const requestedUnit =
    optionalUnit(values.requestedUnit, "unidad") ??
    (requestedQuantity === undefined ? undefined : "unit");
  if ((requestedQuantity === undefined) !== (requestedUnit === undefined)) {
    throw new TypeError("La cantidad y su unidad deben indicarse juntas.");
  }
  const packageCount = optionalPositiveInteger(
    values.packageCount,
    "número de envases",
  );
  const packageSize = optionalPositiveNumber(
    values.packageSize,
    "tamaño del envase",
  );
  const packageUnit =
    optionalUnit(values.packageUnit, "unidad del envase") ??
    (packageSize === undefined ? undefined : "unit");
  if ((packageSize === undefined) !== (packageUnit === undefined)) {
    throw new TypeError(
      "El tamaño y la unidad del envase deben indicarse juntos.",
    );
  }
  const packageType = optionalPackageType(values.packageType);
  const totalAmount = calculateIntentTotal({
    ...(requestedQuantity === undefined ? {} : { requestedQuantity }),
    ...(requestedUnit === undefined ? {} : { requestedUnit }),
    ...(packageCount === undefined ? {} : { packageCount }),
    ...(packageSize === undefined ? {} : { packageSize }),
    ...(packageUnit === undefined ? {} : { packageUnit }),
  });

  return {
    confidence: source.confidence,
    rawText: source.rawText,
    ...(source.source === undefined ? {} : { source: source.source }),
    ...(source.needsReview === undefined
      ? {}
      : { needsReview: source.needsReview }),
    ...(source.reviewReason === undefined
      ? {}
      : { reviewReason: source.reviewReason }),
    product,
    ...(values.variant.trim() ? { variant: values.variant.trim() } : {}),
    ...(values.brandPreference.trim()
      ? { brandPreference: values.brandPreference.trim() }
      : {}),
    ...(requestedQuantity === undefined ? {} : { requestedQuantity }),
    ...(requestedUnit === undefined ? {} : { requestedUnit }),
    ...(packageCount === undefined ? {} : { packageCount }),
    ...(packageSize === undefined ? {} : { packageSize }),
    ...(packageUnit === undefined ? {} : { packageUnit }),
    ...(packageType === undefined ? {} : { packageType }),
    ...(totalAmount === undefined ? {} : { totalAmount }),
  };
}

function optionalPositiveNumber(
  value: string,
  label: string,
): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new TypeError(`La ${label} debe ser un número mayor que cero.`);
  }
  return parsed;
}

function optionalPositiveInteger(
  value: string,
  label: string,
): number | undefined {
  const parsed = optionalPositiveNumber(value, label);
  if (parsed !== undefined && !Number.isInteger(parsed)) {
    throw new TypeError(`El ${label} debe ser un número entero.`);
  }
  return parsed;
}

function optionalUnit(
  value: string,
  label: string,
): ShoppingIntentUnit | undefined {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  const unit = UNIT_ALIASES[normalized] ?? normalized;
  if (!VALID_UNITS.has(unit as ShoppingIntentUnit)) {
    throw new TypeError(`La ${label} no es válida.`);
  }
  return unit as ShoppingIntentUnit;
}

function numberText(value: number | undefined): string {
  return value === undefined ? "" : String(value).replace(".", ",");
}

function unitText(value: ShoppingIntentUnit | undefined): string {
  if (value === undefined || value === "unit") return "";
  return capitalizeFirst(value);
}

function capitalizeFirst(value: string): string {
  return value.length === 0 ? value : value[0]!.toUpperCase() + value.slice(1);
}

function shouldShowUnit(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 && normalized !== "unit";
}

export const PACKAGE_LABELS: Readonly<Record<ShoppingPackageType, string>> = {
  bottle: "Botella",
  can: "Lata",
  carton: "Brik",
  bag: "Bolsa",
  tray: "Bandeja",
  jar: "Bote",
  box: "Caja",
  pack: "Pack",
  tub: "Tarrina",
  tube: "Tubo",
  jug: "Garrafa",
};
function optionalPackageType(value: string): ShoppingPackageType | undefined {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  const aliases: Readonly<Record<string, ShoppingPackageType>> = {
    tarro: "jar",
    tarros: "jar",
    carton: "carton",
    cartón: "carton",
    paquete: "pack",
    paquetes: "pack",
  };
  const type =
    aliases[normalized] ??
    PACKAGE_TYPES.find(
      (candidate) =>
        candidate === normalized ||
        PACKAGE_LABELS[candidate].toLowerCase() === normalized ||
        `${PACKAGE_LABELS[candidate].toLowerCase()}s` === normalized,
    );
  if (!type)
    throw new TypeError(
      "El tipo de envase no es válido. Usa botella, lata, brik, bolsa, bandeja, bote, caja, pack, tarrina, tubo o garrafa.",
    );
  return type;
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    fields: { gap: spacing.sm },
    fieldRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
    numberField: { flexBasis: 112, flexGrow: 1, minWidth: 112 },
    unitField: { flexBasis: 160, flexGrow: 2, minWidth: 160 },
    packageBox: { gap: spacing.sm },
    label: { color: colors.text, fontWeight: "700" },
  });
