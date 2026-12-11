// Единственная точка, через которую фронтенд ходит в бэкенд Wake (backend/app.py).
//
// Повод появиться: «бэкенда нет» — штатное состояние сайта, а не редкая поломка.
// Фронтенд лежит на Cloudflare Pages и отдаёт index.html на любой путь (public/_redirects),
// поэтому запрос к API без развернутого бэкенда приходит обратно на сам сайт: 200 + HTML.
// Наивный res.json() на этом отвечает SyntaxError с куском разметки в тексте, и это
// сообщение юзер видит в панели вместо внятной причины.
import { BACKEND_URL } from "./config";
import { isLoopbackBackend } from "./loopback";
import { authHeader, clearSession } from "./session";
import { BACKEND_TIMEOUT_MS, isAbortError, isTimeoutError, timeoutText } from "./net";

// Событие уходит, когда бэкенд отверг токен: приложение чистит состояние входа,
// а не ждёт, пока пользователь сам сообразит, почему панели пустые.
export const SIGNED_OUT_EVENT = "wake:signed-out";

function signedOut() {
  clearSession();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
}

// message из {error: {code, message}} — то, что бэкенд написал для человека;
// голый JSON в тосте читается как поломка клиента.
const STARLETTE_DEFAULTS = new Set(["Not Found", "Method Not Allowed"]);

function backendMessage(body: string, status: number, path: string): string {
  let detail: string | null = null;
  try {
    const parsed = JSON.parse(body) as {
      error?: { code?: string; message?: string };
      detail?: unknown;
      status?: unknown;
      code?: unknown;
      message?: unknown;
    };
    if (status === 404 && parsed.status === "error" && parsed.code === 404 && parsed.message === "Application not found") {
      return "По настроенному адресу нет развёрнутого бэкенда Wake (Railway: Application not found). Проверьте домен сервиса и VITE_BACKEND_URL.";
    }
    if (parsed.error?.message) {
      return parsed.error.code ? `${parsed.error.message} (${parsed.error.code})` : parsed.error.message;
    }
    // Тело без нашего конверта: {"detail": "..."} у сервиса старше единого
    // формата ошибок и массив деталей у валидации FastAPI. Оба разбираются в
    // человеческую строку, иначе панель печатает сырой JSON.
    if (typeof parsed.detail === "string") detail = parsed.detail;
    else if (Array.isArray(parsed.detail)) {
      const msgs = parsed.detail
        .map((item) => (item && typeof item === "object" && "msg" in item ? String((item as { msg: unknown }).msg) : ""))
        .filter(Boolean);
      if (msgs.length) detail = msgs.slice(0, 2).join("; ");
    }
  } catch {
    // тело не JSON (прокси, страница ошибки хостинга) — показываем его как есть
  }
  // 404/405 на известный маршруту — это не «данных нет», а расхождение версий:
  // сайт собран новее сервиса, который стоит по этому адресу. Дефолтная фраза
  // Starlette («Not Found») ничего человеку не объясняет, а осмысленный detail
  // (например «нет ставок funding по символу X») остаётся собой.
  if ((status === 404 || status === 405) && (detail === null || STARLETTE_DEFAULTS.has(detail))) {
    return `Бэкенд Wake не знает маршрут ${path} (${status}): сервис по этому адресу старше сборки сайта — обновите его или укажите другой адрес.`;
  }
  if (detail) return detail;
  return body || `Бэкенд Wake ${status}`;
}

const IS_LOCAL_BACKEND = isLoopbackBackend(BACKEND_URL);

/** Сообщение о сбое транспорта. DOMException "signal timed out" и "Failed to
 *  fetch" человек не читает как объяснение, а адрес localhost в тексте панели
 *  продакшена выглядит непрофессионально — поэтому на машине говорят про
 *  сервер, а вне неё называют адрес. */
function transportMessage(e: unknown, timeoutMs: number): string {
  if (isTimeoutError(e)) {
    return IS_LOCAL_BACKEND
      ? `Бэкенд Wake ${timeoutText(timeoutMs)}. Функция требует подключённый сервер.`
      : `Бэкенд Wake ${timeoutText(timeoutMs)}: ${BACKEND_URL}`;
  }
  return IS_LOCAL_BACKEND
    ? "Сервер недоступен. Функция требует подключённый бэкенд Wake."
    : `${BACKEND_URL} не отвечает (${e instanceof Error ? e.message : String(e)}). Wake — отдельный сервис, в сборку сайта он не входит.`;
}

export async function backendJson<T>(path: string, init?: RequestInit, timeoutMs: number = BACKEND_TIMEOUT_MS): Promise<T> {
  let res: Response;
  try {
    // Токен подмешивается сюда, а не в каждый вызов: иначе из десяти мест один
    // обязательно забыл бы заголовок, и ошибка выглядела бы как «нет данных».
    const headers = new Headers(init?.headers);
    for (const [key, value] of Object.entries(authHeader())) headers.set(key, value);
    // Свой сигнал у вызывающего есть не всегда, а висящее соединение без ответа
    // — это «загружаю…» до конца открытия вкладки. probeBackend передаёт свой,
    // более короткий: он опрашивает сервис, который может быть не поднят.
    res = await fetch(`${BACKEND_URL}${path}`, { ...init, headers, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    // Отмена по сигналу вызывающего — не ошибка сервиса: пусть тот, кто
    // отменил, разбирается с результатом сам.
    if (isAbortError(e)) throw e;
    throw new Error(transportMessage(e, timeoutMs), { cause: e });
  }
  if (res.status === 401) {
    // Токен просрочен или подписан другим секретом: держать его дальше нельзя,
    // каждый следующий запрос получил бы тот же 401.
    signedOut();
    throw new Error(backendMessage(await readText(res), res.status, path));
  }
  if (!res.ok) {
    // Текст ошибки от бэкенда говорящий (409 «рынок уже резолвлен», 400 «недостаточно
    // shares»), поэтому он идёт в сообщение, а не голый код состояния.
    const message = backendMessage(await readText(res), res.status, path);
    const retryAfter = Number(res.headers?.get?.("Retry-After"));
    if (res.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0) {
      throw new Error(`${message}. Повторите через ${Math.ceil(retryAfter)} с.`);
    }
    throw new Error(message);
  }
  try {
    return (await res.json()) as T;
  } catch {
    if (IS_LOCAL_BACKEND) {
      throw new Error("Бэкенд Wake не настроен. Функция требует подключённый сервер.");
    }
    throw new Error(`по адресу ${BACKEND_URL} бэкенда Wake нет: вместо JSON вернулась страница сайта.`);
  }
}

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

// Текст ошибки для панелей и тостов. String(error) даёт «Error: ...», и этот
// префикс юзер видел в баннере; плюс длинная строка бэкенда растягивает табличную
// ячейку, поэтому срез с многоточием, а не обрыв посреди слова.
export function errorText(e: unknown, max = 140): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export type BackendHealth = { status: "ok"; network: string; dry_run: boolean };

export type BackendReady = { status: string; checks?: Record<string, string> };

// Опрос сервиса — не рабочий запрос: он спрашивает про то, что может быть не
// поднят, и держать браузер 15 с из-за этого нельзя.
//
// Бюджет именно 10 с, а не «быстрые 5», по замеру с живой страницы: у одного
// origin браузер держит шесть соединений, и опрос стоит в той же очереди, что
// /markets/overview и /predict/markets. Второй /ready на загрузке ждал 4.03 с,
// хотя сам сервис отвечал за 1.0 с — то есть пяти секунд хватило бы измерить
// очередь сокетов и назвать её «бэкенд не отвечает».
const PROBE_TIMEOUT_MS = 10_000;

export async function probeBackend(): Promise<BackendHealth> {
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const health = await backendJson<BackendHealth>("/health", { signal }, PROBE_TIMEOUT_MS);
  // /ready читается напрямую, а не через backendJson: его отказ — штатный ответ
  // (503 с перечнем проверок), а не ошибка транспорта, и перечень нужен баннеру,
  // чтобы назвать причину, а не утверждать «недоступен» про отвечающий сервис.
  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}/ready`, { signal });
  } catch (e) {
    // Без этого ветвления таймаут долетал до интерфейса как "signal timed out".
    throw new Error(transportMessage(e, PROBE_TIMEOUT_MS), { cause: e });
  }
  const ready = (await res.json().catch(() => null)) as BackendReady | null;
  if (!res.ok || !ready || ready.status !== "ready") {
    const failing = Object.entries(ready?.checks ?? {})
      .filter(([, state]) => state !== "ok")
      .map(([name, state]) => `${name}: ${state}`);
    throw new Error(
      failing.length
        ? `Бэкенд Wake отвечает, но не готов — ${failing.join(", ")}`
        : "Бэкенд Wake отвечает, но не готов"
    );
  }
  return health;
}
