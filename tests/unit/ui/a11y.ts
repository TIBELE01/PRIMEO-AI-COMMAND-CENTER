import axe from "axe-core";

/**
 * Lance axe-core sur un élément rendu et échoue avec la liste lisible des violations.
 * La règle de contraste est désactivée : jsdom ne calcule pas les styles. Les contrastes des
 * jetons de couleur sont contrôlés séparément (tokens.test.ts).
 */
export async function expectNoA11yViolations(container: Element): Promise<void> {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  const report = results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}) : ${violation.help}\n` +
      violation.nodes.map((node) => `   ${node.html}`).join("\n"),
  );
  if (report.length > 0) {
    throw new Error(`Violations d'accessibilité :\n${report.join("\n")}`);
  }
}
