interface GetDisplayNameParams {
  cardSetName: string;
  mainSetName?: string | null;
  isAdmin: boolean;
}

// Only FULL COMBO names carry parent information. A bare subset name is
// not evidence that it is its own parent (e.g. "Astonishing").
export function extractMainSetName(fullComboName: string): string | undefined {
  const index = fullComboName.indexOf(" - ");
  return index > 0 ? fullComboName.slice(0, index) : undefined;
}

export function isBaseSetName(cardSetName: string, mainSetName: string): boolean {
  // Base set if name equals main set name
  if (cardSetName === mainSetName) return true;
  // Base set if name is "MainSet - MainSet"
  if (cardSetName === `${mainSetName} - ${mainSetName}`) return true;
  
  const delimiter = " - ";
  if (cardSetName.startsWith(mainSetName + delimiter)) {
    const subsetPortion = cardSetName.slice(mainSetName.length + delimiter.length).toLowerCase().trim();
    // Base set if subset portion is "base" or "base set"
    if (['base', 'base set', 'base cards'].includes(subsetPortion)) return true;
  }
  return false;
}

export function getCardSetDisplayName({ cardSetName, mainSetName, isAdmin }: GetDisplayNameParams): { displayName: string; isBaseSet: boolean } {
  if (isAdmin) {
    return { displayName: cardSetName, isBaseSet: false };
  }

  mainSetName = mainSetName || extractMainSetName(cardSetName);
  if (!mainSetName) {
    return { displayName: cardSetName, isBaseSet: false };
  }

  // Check if this is a base set using unified logic
  if (isBaseSetName(cardSetName, mainSetName)) {
    return { displayName: "Base Cards", isBaseSet: true };
  }

  const delimiter = " - ";
  if (cardSetName.startsWith(mainSetName + delimiter)) {
    const subsetPortion = cardSetName.slice(mainSetName.length + delimiter.length);
    if (subsetPortion.trim()) {
      return { displayName: subsetPortion, isBaseSet: false };
    }
  }

  return { displayName: cardSetName, isBaseSet: false };
}

/** Presentation only: keep canonical names and card/set relationships untouched. */
export function getCardSetIdentity(cardSetName: string, mainSetName?: string | null) {
  const masterName = mainSetName || extractMainSetName(cardSetName);
  const { displayName } = getCardSetDisplayName({
    cardSetName, mainSetName: masterName, isAdmin: false,
  });
  return { masterName, subsetName: displayName };
}

/** One-line card context for compact card rows: "Master Set · Subset", with "Base" for base subsets.
 * Presentation only; names without master-set context are shown unchanged. */
export function cardSetLabel(cardSetName: string | null | undefined, mainSetName?: string | null): string {
  const name = (cardSetName ?? "").trim();
  if (!name) return "";
  const { masterName, subsetName } = getCardSetIdentity(name, mainSetName);
  if (!masterName || subsetName === name) return name;
  return `${masterName} · ${subsetName === "Base Cards" ? "Base" : subsetName}`;
}
