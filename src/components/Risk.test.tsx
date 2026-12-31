import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import Risk from "./Risk";
import { backendJson } from "../lib/backend";
import { getCandles, type Candle, type OrderBook } from "../lib/lighter";
import type { RiskAnalysis } from "./types";

vi.mock("../lib/backend", () => ({
  backendJson: vi.fn(),
  errorText: String,
}));
vi.mock("../lib/lighter", () => ({
  getCandles: vi.fn(),
  isTradeable: () => true,
  openInterestUsd: () => 1,
}));
// The tests exercise basket state, not the already-tested native dialog.
vi.mock("./ui", () => ({
  Modal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const market: OrderBook = {
  symbol: "TEST", market_id: 1, market_type: "perp", status: "active",
  taker_fee: "0", maker_fee: "0", min_base_amount: "1", min_quote_amount: "1",
  supported_price_decimals: 2, supported_size_decimals: 2, open_interest: "1",
};
const otherMarket = { ...market, symbol: "OTHER", market_id: 2 };
const candles: Candle[] = [100, 110, 103].map((c, i) => ({
  t: i * 3600000, o: c, h: c, l: c, c, v: 1, V: 1,
}));
const estimate = (value: number): RiskAnalysis => ({
  naive_dollar_volatility: value, portfolio_dollar_volatility: value,
  diversification_score: 0,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function addPosition(symbol = "TEST") {
  fireEvent.click(screen.getByRole("button", { name: /Добавить/ }));
  fireEvent.change(screen.getByRole("textbox", { name: /Поиск рынка/ }), { target: { value: symbol } });
  fireEvent.click(screen.getByRole("button", { name: "Long" }));
}
function changeAmount(value: string) {
  fireEvent.change(screen.getByRole("spinbutton", { name: /Нотионал/ }), { target: { value } });
}
function analyze() {
  fireEvent.click(screen.getByRole("button", { name: "Проанализировать" }));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getCandles).mockResolvedValue(candles);
});
afterEach(cleanup);

describe("risk estimate freshness", () => {
  it("invalidates displayed results on amount edits and basket changes", async () => {
    vi.mocked(backendJson).mockResolvedValue(estimate(100));
    render(<Risk markets={[market, otherMarket]} setToast={vi.fn()} />);
    addPosition();
    analyze();
    await screen.findByText("Реальный риск портфеля");
    changeAmount("2000");
    expect(screen.queryByText("Реальный риск портфеля")).toBeNull();
    analyze();
    await screen.findByText("Реальный риск портфеля");
    addPosition("OTHER");
    expect(screen.queryByText("Реальный риск портфеля")).toBeNull();
  });

  it("does not publish a delayed old result or replace a newer result", async () => {
    const old = deferred<RiskAnalysis>();
    vi.mocked(backendJson).mockReturnValueOnce(old.promise).mockResolvedValueOnce(estimate(222));
    render(<Risk markets={[market, otherMarket]} setToast={vi.fn()} />);
    addPosition();
    analyze();
    await waitFor(() => expect(backendJson).toHaveBeenCalledTimes(1));
    changeAmount("2000");
    analyze();
    await waitFor(() => expect(screen.getAllByText("$222")).toHaveLength(2));
    await act(async () => {
      old.resolve(estimate(111));
      await old.promise;
    });
    expect(screen.getAllByText("$222")).toHaveLength(2);
    expect(screen.queryByText("$111")).toBeNull();
  });

  it("does not publish a result after the input position is removed", async () => {
    const pending = deferred<RiskAnalysis>();
    vi.mocked(backendJson).mockReturnValueOnce(pending.promise);
    render(<Risk markets={[market, otherMarket]} setToast={vi.fn()} />);
    addPosition();
    analyze();
    await waitFor(() => expect(backendJson).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Удалить позицию" }));
    await act(async () => {
      pending.resolve(estimate(100));
      await pending.promise;
    });
    expect(screen.queryByText("Реальный риск портфеля")).toBeNull();
  });
  it("does not start a second estimate request after the tab is left", async () => {
    const pending = deferred<Candle[]>();
    vi.mocked(getCandles).mockReturnValueOnce(pending.promise);
    const setToast = vi.fn();
    const view = render(<Risk markets={[market, otherMarket]} setToast={setToast} />);
    addPosition();
    analyze();
    expect(getCandles).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => {
      pending.resolve(candles);
      await pending.promise;
    });
    expect(backendJson).not.toHaveBeenCalled();
    expect(setToast).not.toHaveBeenCalled();
  });

  it("does not publish an obsolete global error after the tab is left", async () => {
    const pending = deferred<RiskAnalysis>();
    vi.mocked(backendJson).mockReturnValueOnce(pending.promise);
    const setToast = vi.fn();
    const view = render(<Risk markets={[market, otherMarket]} setToast={setToast} />);
    addPosition();
    analyze();
    await waitFor(() => expect(backendJson).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => {
      pending.reject(new Error("late fixture failure"));
      await pending.promise.catch(() => undefined);
    });
    expect(setToast).not.toHaveBeenCalled();
  });
});
