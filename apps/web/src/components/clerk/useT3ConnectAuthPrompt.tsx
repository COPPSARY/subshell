import { useCloudAuth } from "../../cloud/CloudAuthProvider";
import { toastManager } from "../ui/toast";

export function useT3ConnectAuthPrompt() {
  const { signIn } = useCloudAuth();
  const openAuthPrompt = () => {
    void signIn().catch((error: unknown) => {
      toastManager.add({
        type: "error",
        title: "SubShell Connect",
        description: error instanceof Error ? error.message : String(error),
      });
    });
  };
  return { openAuthPrompt };
}
