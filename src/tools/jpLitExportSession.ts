import {
  exportSessionInputSchema,
  exportSessionOutputSchema
} from "../lib/schemas.js";
import type { ExportSessionOutput } from "../lib/schemas.js";
import type { SessionStore } from "../lib/persistence/sessionStore.js";
import type { SessionExporter } from "../lib/persistence/exportSession.js";

export function createJpLitExportSessionTool(
  sessionStore: SessionStore,
  exporter: SessionExporter
) {
  return async (input: unknown) => {
    const parsed = exportSessionInputSchema.parse(input);
    const session = await sessionStore.readById(parsed.session_id);
    const exported = await exporter.exportSession({
      session,
      checkpoint: parsed.history_checkpoint,
      format: parsed.format,
      profile: parsed.profile,
      outputPath: parsed.output_path,
      allowExternalPath: parsed.allow_external_path,
      overwrite: parsed.overwrite,
      includeUnselected: parsed.include_unselected
    });

    const structuredContent: ExportSessionOutput = exportSessionOutputSchema.parse({
      session_id: session.session_id,
      format: parsed.format,
      profile: parsed.profile,
      path: exported.path,
      ...(exported.checkpoint !== undefined ? {history_checkpoint:exported.checkpoint} : {}),
      exported_at: new Date().toISOString(),
      item_count: exported.itemCount,
      ...(exported.searchCount !== undefined ? {search_count: exported.searchCount} : {})
    });

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(structuredContent, null, 2)
        }
      ],
      structuredContent
    };
  };
}
