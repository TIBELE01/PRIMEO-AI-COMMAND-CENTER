import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateOpenApiDocument } from "./openapi-document";

const target = fileURLToPath(new URL("../../../../docs/api/openapi.json", import.meta.url));
writeFileSync(target, await generateOpenApiDocument());
console.warn(`Documentation OpenAPI écrite : ${target}`);
