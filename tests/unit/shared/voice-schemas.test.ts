import { plainTextForSpeech, speakInputSchema, transcribeInputSchema } from "@primeo/shared";
import { describe, expect, it } from "vitest";

describe("schémas vocaux", () => {
  it("plainTextForSpeech retire la mise en forme", () => {
    expect(
      plainTextForSpeech(
        "# Titre\n\n- **Gras** et _italique_\n- `code` [lien](http://x.y)\n\n```js\nignoré()\n```\n> cité",
      ),
    ).toBe("Titre Gras et italique code lien cité");
  });
  it("valide les entrées", () => {
    expect(speakInputSchema.safeParse({ text: "  " }).success).toBe(false);
    expect(speakInputSchema.safeParse({ text: "ok", voiceId: "bad id" }).success).toBe(false);
    expect(
      speakInputSchema.safeParse({ text: "ok", voiceId: "21m00Tcm4TlvDq8ikWAM" }).success,
    ).toBe(true);
    expect(
      transcribeInputSchema.safeParse({ audioBase64: "AA==", mimeType: "video/mp4" }).success,
    ).toBe(false);
    expect(
      transcribeInputSchema.safeParse({
        audioBase64: "AA==",
        mimeType: "audio/webm;codecs=opus",
        language: "fr",
      }).success,
    ).toBe(true);
  });
});
