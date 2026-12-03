import { Alert, Platform } from "react-native";

/**
 * Menampilkan alert info yang bekerja baik di Native (Alert.alert) maupun Web (window.alert).
 */
export function showAlert(title: string, message?: string, onOk?: () => void) {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.alert(message ? `${title}\n\n${message}` : title);
    onOk?.();
    return;
  }
  Alert.alert(title, message, onOk ? [{ text: "OK", onPress: onOk }] : undefined);
}

/**
 * Menampilkan dialog konfirmasi yang bekerja baik di Native maupun Web.
 * Di React Native Web, Alert.alert dengan array buttons tidak menjalankan callback onPress,
 * sehingga di web harus menggunakan window.confirm.
 */
export function confirmDialog(
  title: string,
  message: string,
  onConfirm: () => void | Promise<void>,
  options?: { confirmText?: string; cancelText?: string; destructive?: boolean }
) {
  const confirmText = options?.confirmText ?? "Ya";
  const cancelText = options?.cancelText ?? "Batal";

  if (Platform.OS === "web" && typeof window !== "undefined") {
    const ok = window.confirm(`${title}\n\n${message}`);
    if (ok) {
      void onConfirm();
    }
    return;
  }

  Alert.alert(title, message, [
    { text: cancelText, style: "cancel" },
    {
      text: confirmText,
      style: options?.destructive ? "destructive" : "default",
      onPress: () => {
        void onConfirm();
      },
    },
  ]);
}
