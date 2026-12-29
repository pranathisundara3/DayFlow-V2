
'use client';

import { useState, useEffect, useMemo } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import type { Transaction } from '@/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { addMonths, format, parseISO } from 'date-fns';
import { Label } from '@/components/ui/label';
import { PiggyBank, Loader2, ChevronLeft, ChevronRight, TrendingUp, TrendingDown, Save, PlusCircle, Trash2, Plane, Shirt, UtensilsCrossed, ShoppingBag, Bolt, HeartPulse, Ticket, MoreHorizontal, Salad, Users } from 'lucide-react';
import { usePreferences } from '@/hooks/use-preferences';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';

const TRANSACTION_CATEGORIES = ["Food", "Travel", "Shopping", "Utilities", "Health", "Entertainment", "Income", "Groceries", "Social", "Clothing", "Other"];
const categoryDetails: Record<string, { icon: React.ElementType, color: string }> = {
    'Travel': { icon: Plane, color: 'bg-yellow-100 text-yellow-800' }, 'Clothing': { icon: Shirt, color: 'bg-pink-100 text-pink-800' }, 'Food': { icon: UtensilsCrossed, color: 'bg-rose-100 text-rose-800' }, 'Shopping': { icon: ShoppingBag, color: 'bg-blue-100 text-blue-800' }, 'Utilities': { icon: Bolt, color: 'bg-orange-100 text-orange-800' }, 'Health': { icon: HeartPulse, color: 'bg-red-100 text-red-800' }, 'Entertainment': { icon: Ticket, color: 'bg-purple-100 text-purple-800' }, 'Income': { icon: TrendingUp, color: 'bg-green-100 text-green-800' }, 'Groceries': { icon: Salad, color: 'bg-lime-100 text-lime-800' }, 'Social': { icon: Users, color: 'bg-cyan-100 text-cyan-800' }, 'Other': { icon: MoreHorizontal, color: 'bg-gray-100 text-gray-800' }, 'Transport': { icon: Plane, color: 'bg-yellow-100 text-yellow-800' },
};
const MAX_AMOUNT = 1_000_000_000; // keeps cents well inside safe-integer range
const formatCurrency = (amountInCents: number, symbol = '') => `${symbol}${(amountInCents / 100).toFixed(2)}`;

// Shape of documents returned by the backend (`backend/src/modules/expenses/expenses.module.ts`).
// Amounts are stored server-side as integer cents; the frontend's `Transaction.amount` /
// `monthlyBudget` are also plain cent counts, so the two line up without extra scaling.
interface ApiTransaction {
    _id: string;
    date: string;
    description: string;
    category: string;
    amountCents: number;
    type: 'income' | 'expense';
}
interface ApiBudget {
    _id: string;
    amountCents: number;
}

function apiToTransaction(doc: ApiTransaction): Transaction {
    return { id: doc._id, date: doc.date, description: doc.description, category: doc.category, amount: doc.amountCents, type: doc.type };
}

export default function ExpensesPage() {
    const { preferences } = usePreferences();
    const symbol = preferences.currency;
  const { user } = useAuth();
  const { toast } = useToast();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [monthlyBudget, setMonthlyBudget] = useState(5000000);
  const [isLoading, setIsLoading] = useState(true);
  const [budgetInput, setBudgetInput] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [month, setMonth] = useState(() => format(new Date(), 'yyyy-MM'));

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setIsLoading(true);
    setLoadError('');

    Promise.all([
        apiFetch<ApiTransaction[]>('/expenses/transactions'),
        apiFetch<ApiBudget>('/expenses/budget'),
    ]).then(([txnDocs, budgetDoc]) => {
        if (cancelled) return;
        setTransactions(txnDocs.map(apiToTransaction));
        setMonthlyBudget(budgetDoc.amountCents);
        setBudgetInput((budgetDoc.amountCents / 100).toFixed(2));
    }).catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiError && err.message ? err.message : 'Could not load your expenses. Check your connection and try again.');
    }).finally(() => {
        if (!cancelled) setIsLoading(false);
    });

    return () => { cancelled = true; };
  }, [user, reloadKey]);

  const monthStart = useMemo(() => parseISO(`${month}-01`), [month]);
  const isCurrentMonth = month === format(new Date(), 'yyyy-MM');

  const monthTxns = useMemo(() => transactions.filter(t => t.date.slice(0, 7) === month), [transactions, month]);

  const { totalIncome, totalExpenses, remainingBudget, budgetProgress } = useMemo(() => {
    const income = monthTxns.filter(t => t.type === 'income').reduce((sum, t) => sum + t.amount, 0);
    const expenses = monthTxns.filter(t => t.type === 'expense').reduce((sum, t) => sum + t.amount, 0);
    const progress = monthlyBudget > 0 ? Math.max(0, Math.min(100, (expenses / monthlyBudget) * 100)) : 0;
    return { totalIncome: income, totalExpenses: expenses, remainingBudget: monthlyBudget - expenses, budgetProgress: progress };
  }, [monthTxns, monthlyBudget]);
  const monthlyExpenses = totalExpenses;

   const groupedTransactions = useMemo(() => {
    return [...monthTxns].sort((a, b) => parseISO(b.date).getTime() - parseISO(a.date).getTime())
      .reduce((acc, txn) => {
        const dateKey = format(parseISO(txn.date), 'yyyy-MM-dd');
        if (!acc[dateKey]) acc[dateKey] = [];
        acc[dateKey].push(txn);
        return acc;
      }, {} as Record<string, Transaction[]>);
  }, [monthTxns]);

  const shiftMonth = (delta: number) => setMonth(format(addMonths(monthStart, delta), 'yyyy-MM'));

  const handleSetBudget = async () => {
    if (!user) return;
    const budgetValue = parseFloat(budgetInput);
    if (isNaN(budgetValue) || budgetValue < 0 || budgetValue > MAX_AMOUNT) {
        toast({ variant: 'destructive', title: 'Invalid budget', description: `Enter a budget between 0 and ${MAX_AMOUNT.toLocaleString('en-US')}.` });
        return;
    }
    const budgetInCents = Math.round(budgetValue * 100);
    const previous = monthlyBudget;
    setMonthlyBudget(budgetInCents);
    try {
        await apiFetch<ApiBudget>('/expenses/budget', { method: 'PATCH', body: JSON.stringify({ amountCents: budgetInCents }) });
        toast({ title: 'Budget updated' });
    } catch (err) {
        setMonthlyBudget(previous);
        setBudgetInput((previous / 100).toFixed(2));
        toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Failed to update budget.' });
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    if (!user) return;
    const previous = transactions;
    setTransactions(prev => prev.filter(t => t.id !== id));
    try {
        await apiFetch(`/expenses/transactions/${id}`, { method: 'DELETE' });
    } catch (err) {
        setTransactions(previous);
        toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Failed to delete transaction.' });
    }
  };

  const handleAddTransaction = async (newTxn: { date: string; description: string; category: string; type: 'income' | 'expense'; amountCents: number }) => {
    if (!user) return;
    try {
        const created = await apiFetch<ApiTransaction>('/expenses/transactions', {
            method: 'POST',
            body: JSON.stringify(newTxn),
        });
        setTransactions(prev => [apiToTransaction(created), ...prev]);
    } catch (err) {
        toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Failed to add transaction.' });
    }
  }

  if (isLoading) {
    return (
      <AppLayout>
        <h1 className="sr-only">Expenses</h1>
        <div className="flex justify-center items-center h-full">
          <Loader2 className="h-8 w-8 animate-spin text-primary" /> <p className="ml-2">Loading financial data...</p>
        </div>
      </AppLayout>
    );
  }

  if (loadError) {
    return (
      <AppLayout>
        <h1 className="sr-only">Expenses</h1>
        <div role="alert" className="mx-auto max-w-md space-y-3 rounded-lg border bg-muted/50 p-5 text-center">
          <p className="font-medium">Couldn&apos;t load your expenses</p>
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <Button variant="outline" className="h-10" onClick={() => setReloadKey(k => k + 1)}>Try again</Button>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <h1 className="sr-only">Expenses</h1>
      <div className="mx-auto w-full min-w-0 max-w-3xl space-y-4 pb-24">
        <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
                <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft className="h-5 w-5" /></Button>
                <h2 className="min-w-[9.5rem] whitespace-nowrap text-center text-lg font-semibold" aria-live="polite">{format(monthStart, 'MMMM yyyy')}</h2>
                <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Next month" disabled={isCurrentMonth} onClick={() => shiftMonth(1)}><ChevronRight className="h-5 w-5" /></Button>
            </div>
            <TransactionDialog onSave={handleAddTransaction}><Button className="h-10 shrink-0"><PlusCircle className="mr-2 h-4 w-4" />Add</Button></TransactionDialog>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <StatCard symbol={symbol} title="Income" amount={totalIncome} icon={TrendingUp} variant="income" />
            <StatCard symbol={symbol} title="Spent" amount={totalExpenses} icon={TrendingDown} variant="expense" />
        </div>

        <Card>
            <CardHeader className="p-3 pb-2 sm:p-4 sm:pb-2"><CardTitle className="text-lg">Budget</CardTitle><CardDescription className="break-words">Spent {formatCurrency(monthlyExpenses, symbol)} of {formatCurrency(monthlyBudget, symbol)}. <span className={remainingBudget < 0 ? 'font-medium text-red-600' : 'font-medium'}>{remainingBudget < 0 ? 'Over by ' : 'Left: '}{formatCurrency(Math.abs(remainingBudget), symbol)}</span></CardDescription></CardHeader>
            <CardContent className="px-3 pb-3 pt-0 sm:px-4"><Progress value={budgetProgress} aria-label="Budget used" /><p className="mt-1 text-right text-sm text-muted-foreground">{budgetProgress.toFixed(0)}% used</p></CardContent>
        </Card>

        <Card>
            <CardHeader className="p-3 sm:p-4"><CardTitle className="text-lg">Transactions</CardTitle></CardHeader>
            <CardContent className="p-0 pb-2 sm:p-2">
                 {Object.keys(groupedTransactions).length > 0 ? (
                    <div className="space-y-4">
                        {Object.entries(groupedTransactions).map(([date, txns]) => {
                            const dailyTotal = txns.filter(t => t.type === 'expense').reduce((sum, t) => sum + t.amount, 0);
                            return (
                                <div key={date}>
                                    <div className="flex items-center justify-between gap-2 rounded-t-md border-b bg-muted/50 px-3 py-1.5 text-sm font-medium text-muted-foreground"><span>{format(parseISO(date), 'dd MMM, EEEE')}</span>{dailyTotal > 0 && <span className="shrink-0">Spent {formatCurrency(dailyTotal, symbol)}</span>}</div>
                                    <ul className="divide-y rounded-b-md border-x border-b">
                                        {txns.map((txn) => {
                                            const { icon: Icon, color } = categoryDetails[txn.category] || categoryDetails['Other'];
                                            return (
                                                <li key={txn.id} className="flex items-center justify-between gap-2 p-2 hover:bg-muted/50">
                                                    <div className="flex min-w-0 items-center gap-3"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${color}`}><Icon className="h-4 w-4" /></div><div className="min-w-0"><p className="break-words font-semibold leading-tight">{txn.description}</p><p className="text-xs text-muted-foreground">{txn.category}</p></div></div>
                                                    <div className="flex shrink-0 items-center gap-1">
                                                        <span className={`text-base font-bold ${txn.type === 'income' ? 'text-green-600' : 'text-red-600'}`}>{txn.type === 'income' ? '+' : '-'}{formatCurrency(Math.abs(txn.amount), symbol)}</span>
                                                        <Button variant="ghost" size="icon" className="h-10 w-10 text-destructive" aria-label={`Delete ${txn.description}`} onClick={() => handleDeleteTransaction(txn.id)}><Trash2 className="h-4 w-4" /></Button>
                                                    </div>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </div>
                            );
                        })}
                    </div>
                ) : ( <div className="flex h-24 items-center justify-center px-4 text-center text-muted-foreground">{transactions.length === 0 ? 'No transactions yet. Tap Add to log your first one.' : 'Nothing logged in this month.'}</div> )}
            </CardContent>
        </Card>

        <Card>
            <CardHeader className="p-3 pb-2 sm:p-4 sm:pb-2"><CardTitle className="text-base">Monthly budget</CardTitle></CardHeader>
            <CardContent className="px-3 pb-3 sm:px-4 sm:pb-4">
                <label htmlFor="monthly-budget-input" className="sr-only">Monthly budget</label>
                <div className="flex gap-2"><Input id="monthly-budget-input" className="min-w-0" type="number" inputMode="decimal" placeholder="e.g., 50000.00" value={budgetInput} onChange={(e) => setBudgetInput(e.target.value)} /><Button className="shrink-0" onClick={handleSetBudget}><Save className="mr-2 h-4 w-4" />Save</Button></div>
            </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

function StatCard({ title, amount, icon: Icon, variant, symbol = '' }: { title: string, amount: number, icon?: React.ElementType, variant?: 'income' | 'expense', symbol?: string }) {
    const amountColor = variant === 'income' ? 'text-green-600' : variant === 'expense' ? 'text-red-600' : '';
    return (
        <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-2 sm:p-4"><CardTitle className="text-sm font-medium">{title}</CardTitle>{Icon && <Icon className="h-4 w-4 text-muted-foreground" />}</CardHeader>
            <CardContent className="pt-0 px-3 sm:px-4"><div className={`break-all text-xl font-bold sm:text-2xl ${amountColor}`}>{amount < 0 ? '-' : ''}{formatCurrency(Math.abs(amount), symbol)}</div></CardContent>
        </Card>
    )
}

function TransactionDialog({ children, onSave }: { children: React.ReactNode, onSave: (transaction: { date: string; description: string; category: string; type: 'income' | 'expense'; amountCents: number }) => void }) {
    const [isOpen, setIsOpen] = useState(false);
    const [description, setDescription] = useState('');
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
    const [category, setCategory] = useState('Food');
    const [type, setType] = useState<'income' | 'expense'>('expense');

    const [error, setError] = useState('');

    const handleSave = () => {
        if (!description.trim()) return setError('Enter a description.');
        const value = Number(amount);
        if (!amount.trim() || !Number.isFinite(value) || value <= 0) return setError('Enter an amount greater than 0.');
        if (value > MAX_AMOUNT) return setError(`Amount cannot be more than ${MAX_AMOUNT.toLocaleString('en-US')}.`);
        if (!date) return setError('Choose a date.');
        const amountInCents = Math.round(value * 100);
        onSave({ date, description: description.trim().slice(0, 300), category, type, amountCents: amountInCents });
        setError(''); setDescription(''); setAmount(''); setDate(format(new Date(), 'yyyy-MM-dd')); setCategory('Food'); setType('expense'); setIsOpen(false);
    };

    return (
        <Dialog open={isOpen} onOpenChange={(o) => { setIsOpen(o); if (!o) setError(''); }}>
            <DialogTrigger asChild>{children}</DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto p-4">
                <DialogHeader><DialogTitle>Add New Transaction</DialogTitle><DialogDescription>Enter transaction details. Click save when done.</DialogDescription></DialogHeader>
                <div className="space-y-3 py-4">
                    <div className="space-y-2"><Label htmlFor="date">Date</Label><Input id="date" type="date" className="w-full min-w-0" value={date} onChange={e => setDate(e.target.value)} /></div>
                     <div className="space-y-2"><Label htmlFor="description">Description</Label><Input id="description" maxLength={300} value={description} onChange={e => setDescription(e.target.value)} placeholder="e.g., Morning Coffee" /></div>
                     <div className="space-y-2"><Label htmlFor="amount">Amount</Label><Input id="amount" type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="e.g., 150.00" /></div>
                     <div className="space-y-2">
                        <Label htmlFor="category">Category</Label>
                        <Select value={category} onValueChange={setCategory}>
                            <SelectTrigger id="category"><SelectValue placeholder="Select a category" /></SelectTrigger>
                            <SelectContent>{TRANSACTION_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                     <div className="space-y-2">
                        <Label htmlFor="type">Type</Label>
                         <Select value={type} onValueChange={(value) => { setType(value as 'income' | 'expense'); if (value === 'income' && category === 'Food') setCategory('Income'); else if (value === 'expense' && category === 'Income') setCategory('Food'); }}>
                            <SelectTrigger id="type"><SelectValue placeholder="Select a type" /></SelectTrigger>
                            <SelectContent><SelectItem value="expense">Expense</SelectItem><SelectItem value="income">Income</SelectItem></SelectContent>
                        </Select>
                    </div>
                </div>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setIsOpen(false)}>Cancel</Button><Button onClick={handleSave}>Save</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
