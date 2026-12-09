import type { LearningStatus, LocaleCode } from "@ucb/shared-types";

/**
 * Shared UI formatting, theme, and status helpers used across admin-web, auth-web, and demo-web.
 * Database dates are always UTC; UI converts to Asia/Tokyo (or user-selected timezone).
 */
export function formatLocalTime(
  isoUtc: string | null | undefined,
  timeZone = "Asia/Tokyo",
  locale: LocaleCode = "zh-CN"
): string {
  if (!isoUtc) return "-";
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(isoUtc));
  } catch {
    return isoUtc;
  }
}

export function applyThemeMode(mode: "light" | "dark"): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  if (mode === "dark") {
    html.classList.add("dark");
  } else {
    html.classList.remove("dark");
  }
  try {
    localStorage.setItem("ucb_theme_mode", mode);
  } catch {
    // Ignore storage errors
  }
}

export function getSavedThemeMode(): "light" | "dark" {
  if (typeof localStorage === "undefined") return "light";
  return localStorage.getItem("ucb_theme_mode") === "dark" ? "dark" : "light";
}

export function learningStatusTagType(
  status: LearningStatus
): "info" | "warning" | "danger" | "success" {
  switch (status) {
    case "MASTERED":
      return "success";
    case "LEARNING":
      return "warning";
    case "REVIEW":
      return "danger";
    default:
      return "info";
  }
}

export function learningStatusLabel(status: LearningStatus, locale: LocaleCode = "zh-CN"): string {
  const map: Record<LocaleCode, Record<LearningStatus, string>> = {
    "zh-CN": { NEW: "未学习", LEARNING: "学习中", REVIEW: "需复习", MASTERED: "已掌握" },
    "ja-JP": { NEW: "未学習", LEARNING: "学習中", REVIEW: "要復習", MASTERED: "習得済み" },
    "en-US": { NEW: "New", LEARNING: "Learning", REVIEW: "Review", MASTERED: "Mastered" },
  };
  return map[locale]?.[status] ?? status;
}
