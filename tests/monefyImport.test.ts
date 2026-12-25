import { describe, expect, it } from "vitest";
import { importMonefy, parseCsv } from "../src/monefyImport";

const header = "date,account,category,amount,currency,converted amount,currency,description\r\n";
describe("перенос Monefy", () => {
  it("сохраняет остатки и заметки, объединяет две стороны перевода без искажения статистики", () => {
    const result = importMonefy(header + [
      "01.07.2026,Cash,InitialBalance,100,RUB,100,RUB,",
      '02.07.2026,Cash,Food,-1.25,RUB,-1.25,RUB,"Кофе, булочка"',
      "02.07.2026,Cash,Salary,20,RUB,20,RUB,",
      "03.07.2026,Cash,ExpenseTransfer,-10,RUB,-10,RUB,",
      "03.07.2026,Savings,IncomeTransfer,10,RUB,10,RUB,",
    ].join("\r\n"));
    expect(result.summary).toMatchObject({ sourceRows: 5, operations: 3, incomes: 1, expenses: 1, transfers: 1, openingBalances: 1 });
    expect(result.summary.accounts.map((a) => a.balance)).toEqual([10875, 1000]);
    expect(result.state.entries[0].note).toBe("Кофе, булочка");
    expect(result.state.accounts.map((a) => a.name)).toEqual(["Наличные", "Накопления"]);
    expect(result.state.categories.map((c) => c.name)).toEqual(["Еда", "Зарплата"]);
  });
  it("обрабатывает BOM, кавычки, переносы строк и повторяющиеся реальные операции", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x""y","a\nb"\r\n')).toEqual([["a", "b"], ['x"y', "a\nb"]]);
    const row = '01.07.2026,Cash,Food,-10,RUB,-10,RUB,"Заметка\nсо строкой"';
    expect(importMonefy(header + row + "\n" + row).state.entries).toHaveLength(2);
  });
  it("останавливает неоднозначный или неполный перевод", () => {
    const out = "01.07.2026,Cash,ExpenseTransfer,-10,RUB,-10,RUB,";
    expect(() => importMonefy(header + out)).toThrow("пар перевода");
    expect(() => importMonefy(header + [out, "01.07.2026,A,IncomeTransfer,10,RUB,10,RUB,", "01.07.2026,B,IncomeTransfer,10,RUB,10,RUB,"].join("\n"))).toThrow("пар перевода");
  });
  it("разрешает одинаковые переводы в разные копилки, не удаляя строки", () => {
    const out = "01.07.2026,Cash,ExpenseTransfer,-10,RUB,-10,RUB,";
    const result = importMonefy(header + [out, out,
      "01.07.2026,A,IncomeTransfer,10,RUB,10,RUB,",
      "01.07.2026,B,IncomeTransfer,10,RUB,10,RUB,"
    ].join("\n"));
    expect(result.summary).toMatchObject({sourceRows: 4, operations: 2, transfers: 2, expenses: 0, incomes: 0, unpairedTransfers: []});
    expect(result.summary.accounts.map(a => a.balance)).toEqual([-2000, 1000, 1000]);
    expect(new Set(result.state.entries.map(e => e.toId)).size).toBe(2);
  });
  it("сохраняет встречные переводы между двумя счетами и одинаковые непарные списания", () => {
    const row = (a: string, c: string, n: number) => `01.07.2026,${a},${c},${n},RUB,${n},RUB,`;
    const reciprocal = importMonefy(header + [
      row("A", "ExpenseTransfer", -10), row("B", "ExpenseTransfer", -10),
      row("A", "IncomeTransfer", 10), row("B", "IncomeTransfer", 10),
    ].join("\n"));
    expect(reciprocal.summary.transfers).toBe(2);
    expect(reciprocal.summary.accounts.map(a => a.balance)).toEqual([0,0]);
    const partial = importMonefy(header + [
      row("A", "ExpenseTransfer", -10), row("A", "ExpenseTransfer", -10),
      row("B", "IncomeTransfer", 10),
    ].join("\n"), {allowUnpairedTransfers:true});
    expect(partial.summary).toMatchObject({transfers:1, expenses:1, sourceRows:3});
    expect(partial.summary.accounts.map(a => a.balance)).toEqual([-2000,1000]);
  });
  it("с согласия сохраняет непарные списания и зачисления без выдуманного счёта", () => {
    const csv = header + [
      "01.07.2026,Cash,InitialBalance,100,RUB,100,RUB,",
      "02.07.2026,Cash,ExpenseTransfer,-30,RUB,-30,RUB,Удалённый счёт",
      "03.07.2026,A,IncomeTransfer,10,RUB,10,RUB,",
    ].join("\n");
    expect(() => importMonefy(csv)).toThrow("0 пар перевода");
    const result = importMonefy(csv, {allowUnpairedTransfers: true});
    expect(result.summary).toMatchObject({sourceRows: 3, operations: 2, transfers: 0, incomes: 1, expenses: 1});
    expect(result.summary.unpairedTransfers.map(r => [r.number,r.amount])).toEqual([[3,-3000],[4,1000]]);
    expect(result.summary.accounts.map(a => a.balance)).toEqual([7000,1000]);
    expect(result.state.entries[0].note).toBe("Удалённый счёт");
    expect(result.state.categories.map(c => c.name)).toEqual(["Перевод на отсутствующий счёт","Перевод с отсутствующего счёта"]);
  });
  it("не угадывает неоднозначные переводы даже при разрешении непарных", () => {
    const csv = header + [
      "01.07.2026,A,ExpenseTransfer,-10,RUB,-10,RUB,",
      "01.07.2026,B,ExpenseTransfer,-10,RUB,-10,RUB,",
      "01.07.2026,C,IncomeTransfer,10,RUB,10,RUB,",
      "01.07.2026,D,IncomeTransfer,10,RUB,10,RUB,",
    ].join("\n");
    expect(() => importMonefy(csv, {allowUnpairedTransfers: true})).toThrow("ручное уточнение");
  });
  it("не скрывает ошибки даты, валюты и незакрытые кавычки", () => {
    expect(() => importMonefy(header + "31.02.2026,Cash,Food,-10,RUB,-10,RUB,")).toThrow("дата");
    expect(() => importMonefy(header + "01.07.2026,Cash,Food,-10,USD,-900,RUB,")).toThrow("только RUB");
    expect(() => parseCsv('a,"b')).toThrow("незакрытая");
  });
});
