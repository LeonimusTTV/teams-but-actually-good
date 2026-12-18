import notificationStyles from "../styles/notifications.css";
import { injectBrandStyles } from "../styles/brand";
import { injectStyles } from "./styles";

const CONTAINER_ID = "tbg-notification-container";

export type NotificationType = "info" | "success" | "warning" | "error";

export interface NotificationAction {
  label: string;
  onClick(): void;
  /** Highlight this action. Default false. */
  primary?: boolean;
  /** Close the notification after the click. Default true. */
  dismiss?: boolean;
}

export interface NotificationOptions {
  /**
   * Auto-dismiss delay in ms. Set to 0 to disable.
   * Default 4000, 10000 for warnings and errors.
   */
  duration?: number;
  /** App name shown in the notification header. Default "Teams but (actually) good". */
  appName?: string;
  /** Default "info" */
  type?: NotificationType;
  /** Buttons shown under the message */
  actions?: NotificationAction[];
  /**
   * Notifications sharing a key are merged: while one is visible, a new one
   * with the same key only bumps its counter instead of stacking a new toast.
   */
  dedupeKey?: string;
}

export interface NotificationHandle {
  dismiss(): void;
}

const ICONS: Record<NotificationType, string> = {
  info: `<svg width="20" height="20" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 6.5a.75.75 0 0 0-.75.75v4.5a.75.75 0 0 0 1.5 0v-4.5A.75.75 0 0 0 10 8.5Zm0-3a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"/></svg>`,
  success: `<svg width="20" height="20" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm3.36 5.15a.75.75 0 0 0-1.06.05l-3.1 3.43-1.47-1.47a.75.75 0 1 0-1.06 1.06l2.03 2.03a.75.75 0 0 0 1.09-.03l3.62-4a.75.75 0 0 0-.05-1.07Z"/></svg>`,
  warning: `<svg width="20" height="20" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M8.68 2.79a1.5 1.5 0 0 1 2.64 0l6.5 12A1.5 1.5 0 0 1 16.5 17h-13a1.5 1.5 0 0 1-1.32-2.21l6.5-12ZM10 7a.75.75 0 0 0-.75.75v3.5a.75.75 0 0 0 1.5 0v-3.5A.75.75 0 0 0 10 7Zm0 6a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"/></svg>`,
  error: `<svg width="20" height="20" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16ZM7.8 6.74a.75.75 0 0 0-1.06 1.06L8.94 10l-2.2 2.2a.75.75 0 1 0 1.06 1.06L10 11.06l2.2 2.2a.75.75 0 1 0 1.06-1.06L11.06 10l2.2-2.2a.75.75 0 0 0-1.06-1.06L10 8.94 7.8 6.74Z"/></svg>`,
};

interface ActiveToast {
  element: HTMLElement;
  count: number;
  restartTimer(): void;
}

const activeByKey = new Map<string, ActiveToast>();

function safeSetInnerHTML(el: HTMLElement, html: string) {
  const policy = window.__tbg_trusted_policy;
  if (policy) {
    el.innerHTML = policy.createHTML(html) as unknown as string;
  } else {
    el.innerHTML = html;
  }
}

function getOrCreateContainer(): HTMLElement {
  let container = document.getElementById(CONTAINER_ID);
  if (!container) {
    container = document.createElement("div");
    container.id = CONTAINER_ID;
    const mountTarget =
      document.querySelector<HTMLElement>(".fui-FluentProvider") ??
      document.body;
    mountTarget.appendChild(container);
  }
  return container;
}

function dismiss(toast: HTMLElement) {
  if (toast.classList.contains("tbg-notification-out")) return;
  const key = toast.dataset.dedupeKey;
  if (key && activeByKey.get(key)?.element === toast) activeByKey.delete(key);
  toast.classList.add("tbg-notification-out");
  toast.addEventListener("animationend", () => toast.remove(), { once: true });
  // Fallback if animations are disabled
  setTimeout(() => toast.remove(), 400);
}

function show(
  title: string,
  message: string | undefined,
  options: NotificationOptions,
): NotificationHandle {
  const type = options.type ?? "info";
  const {
    duration = type === "warning" || type === "error" ? 10000 : 4000,
    appName = "Teams but (actually) good",
    actions = [],
    dedupeKey,
  } = options;

  injectBrandStyles();
  injectStyles(notificationStyles, "tbg-notification-styles");

  const existing = dedupeKey ? activeByKey.get(dedupeKey) : undefined;
  if (
    existing &&
    existing.element.isConnected &&
    !existing.element.classList.contains("tbg-notification-out")
  ) {
    existing.count++;
    const badge = existing.element.querySelector(".tbg-notification-count");
    if (badge) {
      badge.textContent = `×${existing.count}`;
      (badge as HTMLElement).hidden = false;
    }
    existing.restartTimer();
    return { dismiss: () => dismiss(existing.element) };
  }

  const container = getOrCreateContainer();

  const toast = document.createElement("div");
  toast.className = `tbg-notification tbg-notification-${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.setAttribute("aria-live", type === "error" ? "assertive" : "polite");

  const header = document.createElement("div");
  header.className = "tbg-notification-header";

  const brand = document.createElement("span");
  brand.className = "tbg-notification-brand";
  brand.textContent = "(a)";

  const appNameEl = document.createElement("span");
  appNameEl.className = "tbg-notification-app-name";
  appNameEl.textContent = appName;

  const count = document.createElement("span");
  count.className = "tbg-notification-count";
  count.hidden = true;

  const closeBtn = document.createElement("button");
  closeBtn.className = "tbg-notification-close";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.textContent = "✕";
  closeBtn.addEventListener("click", () => dismiss(toast));

  header.append(brand, appNameEl, count, closeBtn);

  const content = document.createElement("div");
  content.className = "tbg-notification-content";

  const iconWrap = document.createElement("div");
  iconWrap.className = "tbg-notification-icon";
  safeSetInnerHTML(iconWrap, ICONS[type]);

  const body = document.createElement("div");
  body.className = "tbg-notification-body";

  const titleEl = document.createElement("span");
  titleEl.className = "tbg-notification-title";
  titleEl.textContent = title;
  body.appendChild(titleEl);

  if (message) {
    const msgEl = document.createElement("span");
    msgEl.className = "tbg-notification-message";
    msgEl.textContent = message;
    body.appendChild(msgEl);
  }

  content.append(iconWrap, body);
  toast.append(header, content);

  if (actions.length > 0) {
    const actionsEl = document.createElement("div");
    actionsEl.className = "tbg-notification-actions";
    for (const action of actions) {
      const button = document.createElement("button");
      button.className =
        "tbg-notification-action" +
        (action.primary ? " tbg-notification-action-primary" : "");
      button.textContent = action.label;
      button.addEventListener("click", () => {
        try {
          action.onClick();
        } catch (error) {
          console.error("[Notifications] action failed:", error);
        }
        if (action.dismiss !== false) dismiss(toast);
      });
      actionsEl.appendChild(button);
    }
    toast.appendChild(actionsEl);
  }

  container.appendChild(toast);

  // Auto-dismiss, paused while the pointer is over the notification
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restartTimer = () => {
    if (timer) clearTimeout(timer);
    if (duration > 0) timer = setTimeout(() => dismiss(toast), duration);
  };
  toast.addEventListener("mouseenter", () => timer && clearTimeout(timer));
  toast.addEventListener("mouseleave", restartTimer);
  restartTimer();

  if (dedupeKey) {
    toast.dataset.dedupeKey = dedupeKey;
    activeByKey.set(dedupeKey, { element: toast, count: 1, restartTimer });
  }

  return { dismiss: () => dismiss(toast) };
}

/**
 * Shows a notification in the bottom right corner of Teams.
 * Safe to call before the page is ready: it waits for document.body.
 */
export function injectNotificationModal(
  title: string,
  message?: string,
  options: NotificationOptions = {},
): NotificationHandle {
  if (document.body) return show(title, message, options);

  let handle: NotificationHandle | null = null;
  let cancelled = false;
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      if (!cancelled) handle = show(title, message, options);
    },
    { once: true },
  );
  return {
    dismiss: () => {
      cancelled = true;
      handle?.dismiss();
    },
  };
}

type ShortcutOptions = Omit<NotificationOptions, "type">;

/** Shortcuts for injectNotificationModal with a type */
export const notify = {
  info: (title: string, message?: string, options: ShortcutOptions = {}) =>
    injectNotificationModal(title, message, { ...options, type: "info" }),
  success: (title: string, message?: string, options: ShortcutOptions = {}) =>
    injectNotificationModal(title, message, { ...options, type: "success" }),
  warning: (title: string, message?: string, options: ShortcutOptions = {}) =>
    injectNotificationModal(title, message, { ...options, type: "warning" }),
  error: (title: string, message?: string, options: ShortcutOptions = {}) =>
    injectNotificationModal(title, message, { ...options, type: "error" }),
};
