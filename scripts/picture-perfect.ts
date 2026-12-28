import { pool } from "../server/db";
import { historyPage } from "../server/services/photoHistory";
import { definePicture } from "../server/services/picturePerfect";

async function main() {
  const [mode = "preview", cursor = "0", confirm] = process.argv.slice(2);
  if (mode === "define" && cursor === "CONFIRM-DEFINITION") return definePicture();
  if (mode !== "preview" && !(mode === "reconcile" && confirm === "CONFIRM-HISTORY"))
    throw Error("Use preview [cursor]");
  const result = await historyPage(Number(cursor), mode === "reconcile");
  console.log(JSON.stringify(result));
  if (result.results.failed) process.exitCode = 1;
}
main()
  .catch(() => {
    console.error(
      "Picture Perfect operation failed; check configuration and retry from last successful cursor.",
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
