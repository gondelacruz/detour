import { describe, expect, it } from 'vitest';
import { balances, importExpenses, parseCsv, settle } from './money';
import { Expense, Person } from './trips';

const people: Person[] = [{ id: 'me', name: 'Gonzalo', me: true }, { id: 'a', name: 'Ana López' }, { id: 's', name: 'Sam' }];
const e = (amount: number, paidBy: string, split: string[]): Expense => ({ id: String(Math.random()), what: 'x', amount, paidBy, split, date: '2027-04-02', category: 'Food' });

describe('who owes whom', () => {
  it('balances and the fewest payments', () => {
    const net = balances([e(90, 'me', ['me', 'a', 's']), e(30, 'a', ['a', 's'])], people);
    expect(net.get('me')).toBe(60);
    expect(net.get('a')).toBe(-15);
    expect(net.get('s')).toBe(-45);
    expect(settle(net)).toEqual([{ from: 's', to: 'me', amount: 45 }, { from: 'a', to: 'me', amount: 15 }]);
  });
  it('nothing to settle when even', () => {
    expect(settle(balances([e(20, 'me', ['me', 'a']), e(20, 'a', ['me', 'a'])], people))).toEqual([]);
  });
});

describe('bringing expenses in', () => {
  it('reads quotes and semicolons', () => {
    expect(parseCsv('a;"b;c";"say ""hi"""\n1;2;3')).toEqual([['a', 'b;c', 'say "hi"'], ['1', '2', '3']]);
  });
  it('a Tricount-style export with a payer column', () => {
    const got = importExpenses('Title,Amount,Paid by,Date\nRamen,"42,50",Ana,02/04/2027\nTaxi,18,Nobody,03/04/2027\n', people);
    expect(got.skipped).toBe(1);
    expect(got.expenses).toHaveLength(1);
    expect(got.expenses[0]).toMatchObject({ what: 'Ramen', amount: 42.5, paidBy: 'a', date: '2027-04-02', split: ['me', 'a', 's'] });
  });
  it('a Splitwise-style export with a column per person', () => {
    const csv = 'Date,Description,Category,Cost,Currency,Gonzalo,Ana,Sam\n2027-04-02,Hostel,Lodging,90.00,EUR,60.00,-30.00,-30.00\n2027-04-03,Snacks,Food,10.00,EUR,-5.00,5.00,0.00\n2027-04-05,Total balance,,,EUR,55,-25,-30\n';
    const got = importExpenses(csv, people);
    expect(got.expenses.map((x) => [x.what, x.paidBy, x.split])).toEqual([['Hostel', 'me', ['me', 'a', 's']], ['Snacks', 'a', ['me', 'a']]]);
  });
});
