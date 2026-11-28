const PASTA_SHAPES = new Map<string, string>(
  (
    [
      ["espagueti", "espaguetis", "spaghetti", "spaghettis"],
      ["macarron", "macarrones", "penne", "pluma", "plumas"],
      ["espiral", "espirales", "fusilli", "rotini", "helices"],
      ["fideo", "fideos"],
      ["cabellin"],
      ["tallarin", "tallarines", "tagliatelle", "fettuccine", "linguine"],
      ["lazo", "lazos", "lacito", "lacitos", "farfalle"],
      ["rigatoni"],
      ["tortiglioni"],
      ["conchiglie", "caracolas"],
      ["lasana", "lasagna"],
      ["canelon", "canelones", "cannelloni"],
      ["ravioli", "raviolis"],
      ["tortellini", "tortellinis"],
      ["noqui", "noquis", "gnocchi"],
    ] as const
  ).flatMap(([shape, ...aliases]) =>
    [shape, ...aliases].map((alias) => [alias, shape] as const),
  ),
);

const ALIASES = new Map([
  ["banana", "platano"],
  ["bananas", "platano"],
  ["papa", "patata"],
  ["papas", "patata"],
  ["vacuno", "ternera"],
  ["res", "ternera"],
  ["porcino", "cerdo"],
  ["yogurt", "yogur"],
  ["yogures", "yogur"],
  ["panes", "pan"],
  ["hortaliza", "verdura"],
  ["hortalizas", "verdura"],
]);
const MEAT_TYPES = new Set([
  "carne",
  "ternera",
  "cerdo",
  "pollo",
  "pavo",
  "cordero",
  "conejo",
  "pato",
  "buey",
]);
const MEAT_CUTS = new Set([
  "bistec",
  "filete",
  "solomillo",
  "chuleta",
  "lomo",
  "pechuga",
  "muslo",
  "contramuslo",
  "entrecot",
  "costilla",
  "escalope",
  "cadera",
  "secreto",
  "panceta",
  "chuleton",
  "aguja",
  "picada",
]);
const DISTINCT_MEAT_CUTS = new Set([
  "contramuslo",
  "entrecot",
  "panceta",
  "chuleton",
]);
const FISH_TYPES = new Set([
  "pescado",
  "merluza",
  "salmon",
  "atun",
  "bonito",
  "rape",
  "lenguado",
  "dorada",
  "lubina",
  "bacalao",
  "trucha",
  "sardina",
  "caballa",
  "boqueron",
  "anchoa",
]);
const FISH_CUTS = new Set(["filete", "lomo", "rodaja", "cola", "ventresca"]);
const BREAD_TYPES = new Set([
  "pan",
  "baguette",
  "hogaza",
  "panecillo",
  "barra",
]);
const GENERIC_TYPES = new Map([
  [
    "fruta",
    new Set([
      "manzana",
      "platano",
      "pera",
      "naranja",
      "mandarina",
      "fresa",
      "uva",
      "kiwi",
      "melocoton",
      "sandia",
      "melon",
      "pina",
      "mango",
    ]),
  ],
  [
    "verdura",
    new Set([
      "acelga",
      "espinaca",
      "zanahoria",
      "brocoli",
      "coliflor",
      "calabacin",
      "berenjena",
      "pimiento",
      "cebolla",
      "lechuga",
      "tomate",
      "pepino",
      "judia",
    ]),
  ],
  ["legumbre", new Set(["garbanzo", "lenteja", "alubia", "frijol"])],
]);
const HEAD_END = /\b(?:de|del|con|al|a la|en salsa|para|sin|sabor)\b/;
const ANIMAL_DESCRIPTION_END = /\b(?:con|al|a la|en salsa|sabor|y)\b/;
const CATALOG_PREFIX =
  /^(?:producto (?:de )?(?:alcampo|dia|mercadona|eroski)|producto|pack(?: familiar)?|bandeja)(?: de)?\s+/;
const CONTAINER_PREFIX =
  /^(\d+ (?:x )?)?(botellas?|cajas?|botes?|tarros?|latas?|bolsas?|rollos?|capsulas?|docenas?) de /;
const PREPARATION =
  /\b(?:preparad[ao]s?|list[ao]s? para (?:comer|calentar)|instantane[ao]s?|rellen[ao]s?|adobad[ao]s?|marinad[ao]s?|rebozad[ao]s?|empanad[ao]s?|frit[ao]s?|asad[ao]s?|guisad[ao]s?|alinad[ao]s?|gratinad[ao]s?)\b/;
const ADDED_INGREDIENT =
  /\b(?:en (?:salsa|escabeche|aceite|vinagre|adobo|tomate)|sabor|(?:al|a la) (?!natural\b|vapor\b|huevo\b)[a-z]+|con (?!abre\b|cierre\b|tapon\b|\d)[a-z]+|y [a-z]+)\b/;
const PASTA_COMPOSITION =
  /\b(?:dientes|dental|dentifrico|hojaldre|quebrada|untable|arcilla|miso|tahini|de modelar|de papel|de te|gominolas?|caramelos?|bolleria|precocid[ao]s?|raviolis?|tortellinis?|pollo|pavo|ternera|carne|atun|salmon|bacon|jamon|pesto|carbonara|bolonesa|bechamel|queso|verduras|gambas|champinones|mac cheese)\b/;
const PASTA_INGREDIENT =
  /\bcon (?:huevos?|semola|harina|trigo|maiz|arroz|proteina|fibra)\b/g;
const PRODUCT_FORMS = new Map([
  [
    "leche",
    /\b(?:corporal|limpiadora|condensada|evaporada|infantil|en polvo|de (?:soja|avena|almendras?|coco))\b/,
  ],
  ["huevo", /\b(?:de chocolate|de caramelo|en polvo)\b/],
  ["pan", /\b(?:rallad[ao]s?|de ajo)\b/],
  [
    "tomate",
    /\b(?:triturad[ao]s?|concentrad[ao]s?|pelad[ao]s?|sec[ao]s?|en conserva)\b/,
  ],
  [
    "yogur",
    /\b(?:de (?:fresa|limon|vainilla|fruta|chocolate|soja|coco)|vegetal)\b/,
  ],
]);
const NON_SPECIFIC_WORDS = new Set([
  "al",
  "con",
  "de",
  "del",
  "el",
  "la",
  "las",
  "los",
  "para",
  "un",
  "una",
  "y",
  "normal",
  "normales",
  "seca",
  "seco",
  "secas",
  "secos",
  "simple",
  "paquete",
  "paquetes",
  "g",
  "kg",
  "gr",
  "l",
  "ml",
]);

/** A mention in ingredients, purpose or flavour does not identify the product. */
export function matchesProductLink(
  query: string,
  product: { name: string; brand?: string | null | undefined },
): boolean {
  const request = normalize(query);
  const [requestedType, ...details] = words(request);
  if (!requestedType) return false;

  const brand = normalize(product.brand ?? "");
  let name = normalize(product.name).replace(CATALOG_PREFIX, "");
  if (brand && name.startsWith(`${brand} `))
    name = name.slice(brand.length + 1);
  if (brand && name.endsWith(` ${brand}`))
    name = name.slice(0, -brand.length - 1);
  const container = CONTAINER_PREFIX.exec(name);
  const label =
    container && words(container[2] ?? "")[0] !== requestedType
      ? name.slice(container[0].length)
      : name;
  const primaryWords = words(label.split(HEAD_END, 1)[0] ?? "");
  const actualType = primaryWords[0];
  if (!actualType) return false;

  const labelWords = words(name);
  const supplied = new Set([...labelWords, ...words(brand)]);
  const pasta = requestedType === "pasta" || PASTA_SHAPES.has(requestedType);
  const meat = MEAT_TYPES.has(requestedType);
  const bread = BREAD_TYPES.has(requestedType);
  let sameProduct = requestedType === actualType;
  if (pasta) {
    sameProduct =
      (actualType === "pasta" || PASTA_SHAPES.has(actualType)) &&
      (requestedType === "pasta" || primaryWords.includes(requestedType));
  } else if (meat || FISH_TYPES.has(requestedType)) {
    const types = meat ? MEAT_TYPES : FISH_TYPES;
    const cuts = meat ? MEAT_CUTS : FISH_CUTS;
    const identity = words(name.split(ANIMAL_DESCRIPTION_END, 1)[0] ?? "");
    const matchesFamily =
      types.has(actualType) ||
      (meat && DISTINCT_MEAT_CUTS.has(actualType)) ||
      (cuts.has(actualType) && identity.some((word) => types.has(word)));
    sameProduct =
      matchesFamily &&
      (requestedType === (meat ? "carne" : "pescado") ||
        identity.includes(requestedType));
  } else if (bread && requestedType === "pan") {
    sameProduct =
      BREAD_TYPES.has(actualType) &&
      (actualType !== "barra" || supplied.has("pan"));
  } else if (GENERIC_TYPES.get(requestedType)?.has(actualType)) {
    sameProduct = true;
  }
  if (!sameProduct || !details.every((word) => supplied.has(word)))
    return false;

  const productForm = PRODUCT_FORMS.get(bread ? "pan" : actualType);
  const hasComposition = (text: string) =>
    PREPARATION.test(text) ||
    ADDED_INGREDIENT.test(pasta ? text.replace(PASTA_INGREDIENT, "") : text) ||
    (pasta && PASTA_COMPOSITION.test(text)) ||
    productForm?.test(text) === true;
  return hasComposition(name) === hasComposition(request);
}

function words(value: string): string[] {
  return value
    .split(" ")
    .filter(
      (word) => word && !NON_SPECIFIC_WORDS.has(word) && !/^\d/.test(word),
    )
    .map(
      (word) =>
        PASTA_SHAPES.get(word) ??
        ALIASES.get(word) ??
        word
          .replace(
            /(adobad|marinad|rellen|asad|frit|empanad|rebozad|guisad)[ao]s?$/,
            "$1o",
          )
          .replace(/(on|in)es$/, "$1")
          .replace(/s$/, ""),
    );
}

function normalize(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.join(" ") ?? ""
  );
}
