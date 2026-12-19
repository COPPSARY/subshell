import { createFileRoute } from "@tanstack/react-router";

import { MemoryPage } from "../components/memory/MemoryPage";
import { memorySearchFromUrl } from "../components/memory/memory.logic";

export const Route = createFileRoute("/_chat/memory")({
  validateSearch: memorySearchFromUrl,
  component: MemoryPage,
});
