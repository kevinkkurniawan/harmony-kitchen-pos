'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  ShoppingCart,
  Trash2,
  Tag,
  Store,
  CreditCard,
  FileText,
  FileLock,
  Banknote,
  TrendingUp,
  SlidersHorizontal,
  Loader2,
  Sparkles,
  Zap,
  Percent,
  UserCheck,
  User as UserIcon,
  ShieldAlert,
  ShoppingBag,
} from 'lucide-react';
import { Product, CartItem, Customer, ShiftSummary, PaymentMethod } from '@/types/pos';
import { POSUser } from '@/types/user';
import ReceiptModal from '@/components/ReceiptModal';
import QtyInput from '@/components/QtyInput';
import LoginModal from '@/components/LoginModal';
import ItemMemoModal from '@/components/ItemMemoModal';
import VoidReasonModal from '@/components/VoidReasonModal';
import PinModal from '@/components/PinModal';
import ItemDiscountModal from '@/components/ItemDiscountModal';
import MemberValidationModal from '@/components/MemberValidationModal';
import { grosirSavingLabel, retailUnit, grossLine, grosirSaving, manualSaving } from '@/lib/receipt-lines';
import CashierSummaryModal from '@/components/CashierSummaryModal';
import SettingsModal from '@/components/SettingsModal';
import { PaymentModal } from '@/components/PaymentModal';
import { AlertDialog } from '@/components/AlertDialog';
import { usePOSHardware } from '@/lib/usePOSHardware';
import { useKeyboardShortcuts } from '@/lib/useKeyboardShortcuts';
import { calculateEffectivePrice } from '@/lib/wholesale-rules';

export default function POSClient() {
  const [currentUser, setCurrentUser] = useState<POSUser | null>(null);
  const [isLoginOpen, setIsLoginOpen] = useState(true);

  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [scanQty, setScanQty] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [isOverrideGrosir1, setIsOverrideGrosir1] = useState(false);
  // Mode Olshop: online-shop orders (Shopee etc.) always at retail price, no grosir potongan on the receipt.
  // It stays on across sales and reloads until switched off, since online orders come in batches.
  const [isOlshop, setIsOlshop] = useState(false);
  // PIN accepted for the current sale: unlocks Override Grosir 1 and manual discounts, cleared when the sale ends
  const [authPin, setAuthPin] = useState<string | null>(null);
  const [pinRequest, setPinRequest] = useState<{ title: string; askName?: boolean; onSuccess: (pin: string, name: string) => void } | null>(null);
  // Reseller name asked when Override Grosir 1 is switched on; saved on the sale and printed on the receipt
  const [resellerName, setResellerName] = useState('');
  const [discountItem, setDiscountItem] = useState<CartItem | null>(null);

  // Manual Invoice Discount State
  const [manualDiscountType, setManualDiscountType] = useState<'NOMINAL' | 'PERCENT'>('NOMINAL');
  const [manualDiscountValue, setManualDiscountValue] = useState<number>(0);
  const [manualDiscountReason, setManualDiscountReason] = useState<string>('');

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [voucherCode, setVoucherCode] = useState('');

  const [posSettings, setPosSettings] = useState({
    storeName: 'Harmony Kitchenware',
    storeAddress: 'Jl. Panglima Sudirman No. 65',
    storePhone: '0851 7238 4707',
    receiptFooter: 'Terima kasih atas kunjungan Anda!',
    taxPercent: 0,
    servicePercent: 0,
    printerCashier: 'EPSON TM-T82 Thermal',
    printerKitchen: 'EPSON TM-U220 Dapur',
    printerBar: 'EPSON TM-U220 Bar',
    printerPantry: 'EPSON LX-300+II Pantry',
  });

  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);
  const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [memoItem, setMemoItem] = useState<CartItem | null>(null);
  const [voidItem, setVoidItem] = useState<CartItem | null>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [cashPaid, setCashPaid] = useState<number | ''>('');
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isAlertOpen, setIsAlertOpen] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  const [alertTitle, setAlertTitle] = useState('Perhatian');
  const [alertConfirmFn, setAlertConfirmFn] = useState<(() => void) | undefined>(undefined);
  // In-app message dialog, used instead of the browser's native alert()
  const showNotice = useCallback((title: string, message: string) => {
    setAlertTitle(title);
    setAlertMessage(message);
    setAlertConfirmFn(undefined);
    setIsAlertOpen(true);
  }, []);
  const [lastInvoiceNo, setLastInvoiceNo] = useState('');
  
  const activeTransactionIdRef = useRef<number | null>(null);
  // In-flight creation of the active transaction, so rapid scans don't create two headers
  const creatingTransactionRef = useRef<Promise<number | null> | null>(null);
  // Latest cart, readable outside state updaters (server sync must not run inside setCart updaters)
  const cartRef = useRef<CartItem[]>([]);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const [activeTransactionNo, setActiveTransactionNo] = useState<string | null>(null);

  const [lastReceiptData, setLastReceiptData] = useState<{
    cart: CartItem[];
    cashPaid: number;
    invoiceNo: string;
    orderType: string;
    customer: Customer | null;
    paymentMethod: PaymentMethod;
    discountAmount: number;
    taxAmount: number;
    serviceAmount: number;
    saleDate: string;
    resellerName?: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const [pendingLookups, setPendingLookups] = useState(0);
  const isScanning = pendingLookups > 0;

  const { isConnected, connectPrinter, disconnectPrinter, printText, playBeep } = usePOSHardware({ onError: (message) => showNotice('Printer', message) });

  const fetchProducts = useCallback(async (query = '', showRefreshAnimation = false) => {
    if (showRefreshAnimation) setIsRefreshing(true);
    else setIsLoading(true);

    try {
      const res = await fetch(`/api/products?q=${encodeURIComponent(query)}&limit=40`);
      const json = await res.json();
      if (json.success) {
        setProducts(json.data);
      }
    } catch (err) {
      console.error('Failed to fetch products:', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Debounced Search Fetch
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProducts(searchQuery);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchProducts]);

  const [currentTime, setCurrentTime] = useState<Date | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    setCurrentTime(new Date());
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Unit price of a line: Mode Olshop, Override Grosir 1, else the item's K category band for this qty (same rule as checkout)
  const computeItemPricing = useCallback((product: Product, quantity: number, override: boolean, olshop: boolean) => {
    const calc = calculateEffectivePrice(
      {
        price: product.priceRetail,
        grosir1: product.priceGrosir1,
        grosir2: product.priceGrosir2,
        grosir3: product.priceGrosir3,
        promoRules: product.promoRules,
      },
      quantity,
      override,
      olshop
    );
    const priceType: CartItem['priceType'] = calc.priceSource === 'OVERRIDE_GROSIR_1'
      ? 'override_grosir1'
      : calc.tier ? (`grosir${calc.tier}` as CartItem['priceType']) : 'retail';
    return { selectedPrice: calc.effectivePrice, priceType };
  }, []);

  // Restore persistent state from localStorage on mount
  useEffect(() => {
    try {
      const savedUser = localStorage.getItem('hk_pos_user');
      if (savedUser) {
        setCurrentUser(JSON.parse(savedUser));
        setIsLoginOpen(false);
      }

      const savedOlshop = localStorage.getItem('hk_pos_olshop') === '1';
      setIsOlshop(savedOlshop);

      const savedCart = localStorage.getItem('hk_pos_cart');
      // Override is off after a reload, so lines saved at Grosir 1 go back to their normal price
      if (savedCart) {
        setCart((JSON.parse(savedCart) as CartItem[]).map((item) => {
          if (item.priceType !== 'override_grosir1') return item;
          const { selectedPrice, priceType } = computeItemPricing(item.product, item.quantity, false, savedOlshop);
          return { ...item, selectedPrice, priceType, discount: Math.min(item.discount || 0, selectedPrice) };
        }));
      }

      // Override Grosir 1 is per sale and needs the PIN, so it is no longer kept across reloads
      localStorage.removeItem('hk_pos_grosir_mode');
      localStorage.removeItem('hk_pos_override_grosir');

      const savedCustomer = localStorage.getItem('hk_pos_customer');
      if (savedCustomer) setSelectedCustomer(JSON.parse(savedCustomer));

      const savedTransactionId = localStorage.getItem('hk_pos_transaction_id');
      if (savedTransactionId) activeTransactionIdRef.current = Number(savedTransactionId);

      const savedTransactionNo = localStorage.getItem('hk_pos_transaction_no');
      if (savedTransactionNo) setActiveTransactionNo(savedTransactionNo);
    } catch (e) {
      console.error('Failed to restore POS state from localStorage:', e);
    } finally {
      setIsInitialized(true);
    }
  }, [computeItemPricing]);

  // Sync state to localStorage
  useEffect(() => {
    if (!isInitialized) return;
    if (currentUser) localStorage.setItem('hk_pos_user', JSON.stringify(currentUser));
    else localStorage.removeItem('hk_pos_user');
  }, [currentUser, isInitialized]);

  useEffect(() => {
    if (!isInitialized) return;
    localStorage.setItem('hk_pos_cart', JSON.stringify(cart));
  }, [cart, isInitialized]);

  useEffect(() => {
    if (!isInitialized) return;
    if (isOlshop) localStorage.setItem('hk_pos_olshop', '1');
    else localStorage.removeItem('hk_pos_olshop');
  }, [isOlshop, isInitialized]);

  useEffect(() => {
    if (!isInitialized) return;
    if (selectedCustomer) localStorage.setItem('hk_pos_customer', JSON.stringify(selectedCustomer));
    else localStorage.removeItem('hk_pos_customer');
  }, [selectedCustomer, isInitialized]);

  useEffect(() => {
    if (!isInitialized) return;
    if (activeTransactionIdRef.current) {
      localStorage.setItem('hk_pos_transaction_id', activeTransactionIdRef.current.toString());
    } else {
      localStorage.removeItem('hk_pos_transaction_id');
    }
    
    if (activeTransactionNo) {
      localStorage.setItem('hk_pos_transaction_no', activeTransactionNo);
    } else {
      localStorage.removeItem('hk_pos_transaction_no');
    }
  }, [activeTransactionNo, isInitialized]);

  // Recalculate cart prices when Override Grosir 1 / Mode Olshop changes; a potongan never exceeds the new price
  const applyPricingToCart = useCallback((override: boolean, olshop: boolean) => {
    setCart((prevCart) =>
      prevCart.map((item) => {
        const { selectedPrice, priceType } = computeItemPricing(item.product, item.quantity, override, olshop);
        return { ...item, selectedPrice, priceType, discount: Math.min(item.discount || 0, selectedPrice) };
      })
    );
  }, [computeItemPricing]);

  // Runs the action now if the PIN was already given for this sale, otherwise asks for it first
  const withPin = (title: string, action: () => void) => {
    if (authPin) {
      action();
      return;
    }
    setPinRequest({
      title,
      onSuccess: (pin) => {
        setAuthPin(pin);
        setPinRequest(null);
        action();
      },
    });
  };

  const handleToggleOverrideGrosir1 = () => {
    // The two modes exclude each other: switching Override Grosir 1 on turns Mode Olshop off
    const apply = (next: boolean) => {
      setIsOverrideGrosir1(next);
      if (next) setIsOlshop(false);
      applyPricingToCart(next, false);
    };
    if (isOverrideGrosir1) {
      apply(false);
      setResellerName('');
      return;
    }
    // Like the old POS, switching on always asks the reseller's name together with the PIN
    setPinRequest({
      title: 'Override Grosir 1',
      askName: true,
      onSuccess: (pin, name) => {
        setAuthPin(pin);
        setResellerName(name);
        setPinRequest(null);
        apply(true);
      },
    });
  };

  // No PIN: Mode Olshop only removes the grosir price, it never lowers what the customer pays
  const handleToggleOlshop = () => {
    const next = !isOlshop;
    setIsOlshop(next);
    if (next && isOverrideGrosir1) {
      setIsOverrideGrosir1(false);
      setResellerName('');
    }
    applyPricingToCart(false, next);
  };

  const handleSaveItemDiscount = (target: CartItem, discount: number) => {
    setCart((prevCart) => prevCart.map((item) => (item === target ? { ...item, discount } : item)));
    setDiscountItem(null);
  };

  // Add Item to Cart
  const addToCart = useCallback((product: Product) => {
    playBeep('success');

    const prevCart = cartRef.current;
    const existingIndex = prevCart.findIndex((i) => i.product.id === product.id && !i.isVoided);
    let newQty = scanQty;
    if (existingIndex > -1) {
      newQty = prevCart[existingIndex].quantity + scanQty;
    }

    const { selectedPrice, priceType } = computeItemPricing(product, newQty, isOverrideGrosir1, isOlshop);

    let nextCart: CartItem[];
    if (existingIndex > -1) {
      nextCart = [...prevCart];
      nextCart[existingIndex] = {
        ...nextCart[existingIndex],
        quantity: newQty,
        selectedPrice,
        priceType,
        discount: Math.min(nextCart[existingIndex].discount || 0, selectedPrice),
      };
    } else {
      nextCart = [
        ...prevCart,
        {
          product,
          quantity: scanQty,
          selectedPrice,
          priceType,
        },
      ];
    }
    cartRef.current = nextCart;
    setCart(nextCart);

    // Fire and forget API call for active transaction sync
    (async () => {
      try {
        const itemPayload = {
          cashierName: currentUser?.name || 'Kasir',
          product,
          quantity: scanQty,
          selectedPrice,
        };
        if (!activeTransactionIdRef.current && creatingTransactionRef.current) {
          await creatingTransactionRef.current;
        }
        if (!activeTransactionIdRef.current) {
          creatingTransactionRef.current = (async () => {
            const res = await fetch('/api/transactions/active', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...itemPayload,
                customerId: selectedCustomer?.id || null,
              })
            });
            const json = await res.json();
            if (json.success && json.data) {
              activeTransactionIdRef.current = json.data.id;
              setActiveTransactionNo(json.data.salesposno);
            }
            return activeTransactionIdRef.current;
          })();
          try {
            await creatingTransactionRef.current;
          } finally {
            creatingTransactionRef.current = null;
          }
        } else {
          await fetch(`/api/transactions/active/${activeTransactionIdRef.current}/items`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(itemPayload)
          });
        }
      } catch (e) {
        console.error('Failed to sync active transaction', e);
      }
    })();

    setScanQty(1);
  }, [isOverrideGrosir1, isOlshop, computeItemPricing, playBeep, scanQty, currentUser, selectedCustomer]);

  const updateQty = (index: number, delta: number) => {
    const updated = [...cartRef.current];
    if (!updated[index]) return;
    const newQty = updated[index].quantity + delta;
    const product = updated[index].product;
    const { selectedPrice, priceType } = computeItemPricing(product, Math.max(newQty, 1), isOverrideGrosir1, isOlshop);

    // Sync before the early-exit below: quantity 0 makes the server delete the line,
    // otherwise a removed item stays in the transaction and checkout totals mismatch.
    if (activeTransactionIdRef.current) {
      (async () => {
        try {
          await fetch(`/api/transactions/active/${activeTransactionIdRef.current}/items`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              cashierName: currentUser?.name || 'Kasir',
              product,
              quantity: Math.max(newQty, 0),
              selectedPrice,
            })
          });
        } catch (e) {
          console.error('Failed to sync item update', e);
        }
      })();
    }

    let nextCart: CartItem[];
    if (newQty <= 0) {
      nextCart = updated.filter((_, i) => i !== index);
    } else {
      updated[index] = {
        ...updated[index],
        quantity: newQty,
        selectedPrice,
        priceType,
        discount: Math.min(updated[index].discount || 0, selectedPrice),
      };
      nextCart = updated;
    }
    cartRef.current = nextCart;
    setCart(nextCart);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      e.preventDefault();
      const code = searchQuery.trim();
      const query = code.toLowerCase();
      // Clear right away and resolve each Enter on its own, so back-to-back scans don't
      // mix into one input or reuse the previous barcode while a lookup is in flight.
      setSearchQuery('');

      const exactMatch = products.find((p) => p.barcode.toLowerCase() === query);
      if (exactMatch) {
        addToCart(exactMatch);
        return;
      }

      // The visible product list may still hold results for an older query, so resolve
      // against the server: barcode first, then a fresh name search.
      setPendingLookups((n) => n + 1);
      (async () => {
        try {
          const scan = await fetch(`/api/products/scan?barcode=${encodeURIComponent(code)}`).then(res => res.json());
          if (scan.success && scan.data) {
            addToCart(scan.data);
            return;
          }
          const search = await fetch(`/api/products?q=${encodeURIComponent(code)}&limit=40`).then(res => res.json());
          const results: Product[] = search.success ? search.data : [];
          // Word search can match several sizes; add only an exact name or a single result, else let the cashier pick
          const nameMatch = results.find((p) => p.name.toLowerCase() === query) ?? (results.length === 1 ? results[0] : undefined);
          if (nameMatch) {
            addToCart(nameMatch);
          } else if (results.length > 1) {
            setSearchQuery((current) => current || code);
          } else {
            playBeep('error');
            setSearchQuery((current) => current || code);
          }
        } catch (err) {
          console.error('Search barcode lookup failed:', err);
          playBeep('error');
          setSearchQuery((current) => current || code);
        } finally {
          setPendingLookups((n) => n - 1);
        }
      })();
    }
  };

  // Keyboard Shortcuts
  useKeyboardShortcuts({
    'F2': () => searchInputRef.current?.focus(),
    'F8': () => setIsMemberModalOpen(true),
    'F9': () => openPayment(),
    'F10': () => handleOpenSummaryModal(),
    'Escape': () => {
      setIsMemberModalOpen(false);
      setIsSummaryModalOpen(false);
      setIsSettingsModalOpen(false);
      setMemoItem(null);
      setVoidItem(null);
    }
  });

  const handleSaveMemo = (targetItem: CartItem, memo: string) => {
    setCart((prevCart) =>
      prevCart.map((item) => (item === targetItem ? { ...item, memo } : item))
    );
  };

  const handleConfirmVoid = async (targetItem: CartItem, reason: string) => {
    setCart((prevCart) =>
      prevCart.map((item) =>
        item === targetItem ? { ...item, isVoided: true, voidReason: reason } : item
      )
    );

    // Sync with server active transaction if exists
    if (activeTransactionIdRef.current && targetItem.product?.id) {
      try {
        await fetch(`/api/transactions/active/${activeTransactionIdRef.current}/items`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            product: { id: targetItem.product.id },
            quantity: 0,
            selectedPrice: targetItem.selectedPrice,
          }),
        });
      } catch (err) {
        console.error('Failed to sync voided item with server:', err);
      }
    }
  };

  // Calculations
  const activeCartItems = cart.filter((item) => !item.isVoided);
  // Line total after the per-pcs potongan, the same as the server's qty * (price - disc)
  const lineTotal = (item: CartItem) => (item.selectedPrice - (item.discount || 0)) * item.quantity;
  const rawSubtotal = activeCartItems.reduce((sum, item) => sum + lineTotal(item), 0);
  const needsPin = isOverrideGrosir1 || manualDiscountValue > 0 || activeCartItems.some((item) => (item.discount || 0) > 0);
  // A potongan restored from a reload has no PIN yet: ask for it before payment, the server rejects the sale without it
  const openPayment = () => {
    if (cart.length === 0) return;
    if (needsPin) withPin('PIN Potongan / Override', () => setIsPaymentModalOpen(true));
    else setIsPaymentModalOpen(true);
  };
  
  const memberDiscountPercent = selectedCustomer ? selectedCustomer.discountPercent : 0;
  const memberDiscountAmount = Math.round((rawSubtotal * memberDiscountPercent) / 100);
  const voucherDiscountAmount = voucherCode.trim().toUpperCase() === 'HARMONY10' ? 10000 : 0;
  
  // Manual discount calculation (after subtotal/wholesale, before tax/service)
  let calculatedManualDiscount = 0;
  if (manualDiscountValue > 0) {
    if (manualDiscountType === 'PERCENT') {
      calculatedManualDiscount = Math.round((rawSubtotal * Math.min(100, Math.max(0, manualDiscountValue))) / 100);
    } else {
      calculatedManualDiscount = Math.min(rawSubtotal, Math.max(0, manualDiscountValue));
    }
  }

  const isManualDiscountValid = manualDiscountValue <= 0 || manualDiscountReason.trim().length > 0;
  const totalDiscount = memberDiscountAmount + voucherDiscountAmount + calculatedManualDiscount;
  const afterDiscount = Math.max(0, rawSubtotal - totalDiscount);
  const taxAmount = Math.round((afterDiscount * posSettings.taxPercent) / 100);
  const serviceAmount = Math.round((afterDiscount * posSettings.servicePercent) / 100);
  const grandTotal = afterDiscount + taxAmount + serviceAmount;

  // Checkout Handler
  // The saved user in localStorage can outlive the server session (7 days unused): verify it,
  // and load tax/service rates, which are set on the server.
  useEffect(() => {
    if (!isInitialized || !currentUser) return;
    (async () => {
      try {
        const me = await fetch('/api/users?me=true');
        if (me.status === 401) {
          setCurrentUser(null);
          setIsLoginOpen(true);
          return;
        }
        const settings = await fetch('/api/settings').then((res) => res.json());
        if (settings.success) {
          setPosSettings((prev) => ({ ...prev, ...settings.data }));
        }
      } catch (err) {
        console.error('Failed to verify session / load settings:', err);
      }
    })();
  }, [isInitialized, currentUser]);

  // Drops the open draft from memory and from this browser's saved POS state.
  const forgetActiveTransaction = () => {
    activeTransactionIdRef.current = null;
    setActiveTransactionNo(null);
    try {
      localStorage.removeItem('hk_pos_transaction_id');
      localStorage.removeItem('hk_pos_transaction_no');
    } catch (e) {
      console.error('Failed to clear the saved transaction:', e);
    }
  };

  const handleCheckout = async (finalCashPaid: number, finalPaymentMethod: string): Promise<boolean> => {
    if (activeCartItems.length === 0) return false;

    if (manualDiscountValue > 0 && !manualDiscountReason.trim()) {
      showNotice('Diskon Manual', 'Alasan diskon manual wajib diisi sebelum pembayaran.');
      return false;
    }

    setCashPaid(finalCashPaid);
    setPaymentMethod(finalPaymentMethod as any);
    const changeAmt = Math.max(0, finalCashPaid - grandTotal);

    // Receipt snapshot, stored only after the server has saved the sale: otherwise Reprint Bill
    // could print a receipt for a sale that does not exist.
    const receiptSnapshot = {
      cart: [...cart],
      cashPaid: finalCashPaid,
      orderType: isOverrideGrosir1 ? 'Grosir (Override G1)' : isOlshop ? 'Olshop' : 'Retail',
      customer: selectedCustomer,
      resellerName: isOverrideGrosir1 ? resellerName : '',
      paymentMethod: finalPaymentMethod as PaymentMethod,
      discountAmount: totalDiscount,
      taxAmount,
      serviceAmount,
      saleDate: new Date().toISOString(),
    };

    try {
      const checkoutPayload = {
        cashierName: currentUser?.name || 'Kasir',
        subtotal: rawSubtotal,
        memberDiscountPercent,
        memberDiscountAmount,
        voucherDiscountAmount,
        manualDiscountMode: manualDiscountType,
        manualDiscountValue: manualDiscountValue,
        manualDiscountAmount: calculatedManualDiscount,
        manualDiscountReason: manualDiscountReason.trim() || undefined,
        discountAmount: totalDiscount,
        taxPercent: posSettings.taxPercent,
        taxAmount,
        servicePercent: posSettings.servicePercent,
        serviceAmount,
        total: grandTotal,
        paymentMethod: finalPaymentMethod,
        cashPaid: finalCashPaid,
        isOverrideGrosir: isOverrideGrosir1,
        isOverrideGrosir1: isOverrideGrosir1,
        isOlshop,
        resellerName: isOverrideGrosir1 ? resellerName : undefined,
        pin: needsPin ? authPin : undefined,
        customerId: selectedCustomer?.id || null,
        voucherCode: voucherCode.trim() || undefined,
        notes: '',
      };

      // Saves the whole sale from the cart in one request, without a server-side draft
      const postCartSale = () => fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...checkoutPayload,
          mode: isOverrideGrosir1 ? 'Grosir' : 'Retail',
          change: changeAmt,
          items: cart,
        }),
      });

      let res: Response;
      if (activeTransactionIdRef.current) {
        res = await fetch(`/api/transactions/active/${activeTransactionIdRef.current}/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The cart goes along so the server books what the cashier sees, even if a background item sync was lost
          body: JSON.stringify({ ...checkoutPayload, items: cart }),
        });
        // 404 means the server has no draft with this id (e.g. a saved id that outlived a database
        // reset), so nothing is booked under it: save the sale from the cart instead of failing every
        // checkout until the cart is cancelled. Other errors keep the id, because the draft may still
        // exist or be completed already, and saving from the cart could then book the sale twice.
        if (res.status === 404) {
          forgetActiveTransaction();
          res = await postCartSale();
        }
      } else {
        res = await postCartSale();
      }

      const json = await res.json();
      if (res.status === 401) {
        showNotice('Sesi Berakhir', 'Sesi kasir telah berakhir. Silakan login kembali, lalu ulangi pembayaran.');
        setIsPaymentModalOpen(false);
        setCurrentUser(null);
        setIsLoginOpen(true);
        return false;
      }
      if (!res.ok || !json.success) {
        const errMsg = json.error?.message || json.error || json.message || 'Gagal memproses transaksi checkout.';
        showNotice('Checkout Gagal', String(errMsg));
        return false;
      }

      // The server assigns the invoice number; print that one
      const invoiceNo: string = json.data?.salesposno || activeTransactionNo || '-';
      setLastInvoiceNo(invoiceNo);
      setLastReceiptData({ ...receiptSnapshot, invoiceNo });

      activeTransactionIdRef.current = null;
      setActiveTransactionNo(null);
      setCart([]);
      setManualDiscountValue(0);
      setManualDiscountReason('');
      setIsOverrideGrosir1(false);
      setResellerName('');
      setAuthPin(null);
      fetchProducts(searchQuery);

      // The payment modal now shows "Payment Berhasil" and the change; its Finish button opens the receipt
      return true;
    } catch (e: any) {
      console.error('Failed to post transaction:', e);
      showNotice('Checkout Gagal', `Terjadi kesalahan jaringan atau server saat checkout: ${e.message || 'Error'}`);
      return false;
    }
  };

  const handleClearCart = () => {
    setAlertTitle('Batalkan Transaksi');
    setAlertMessage('Apakah Anda yakin ingin membatalkan transaksi ini? Semua item akan dihapus.');
    setAlertConfirmFn(() => async () => {
      if (activeTransactionIdRef.current) {
        try {
          await fetch(`/api/transactions/active/${activeTransactionIdRef.current}`, {
            method: 'DELETE',
          });
        } catch (e) {
          console.error('Failed to void transaction', e);
        }
      }
      activeTransactionIdRef.current = null;
      setActiveTransactionNo(null);
      setCart([]);
      setManualDiscountValue(0);
      setManualDiscountReason('');
      setIsOverrideGrosir1(false);
      setResellerName('');
      setAuthPin(null);
      setIsAlertOpen(false);
      setAlertConfirmFn(undefined);
    });
    setIsAlertOpen(true);
  };

  const handleConfirmRemoveItem = (item: CartItem, originalIdx: number) => {
    setAlertTitle('Hapus Item');
    setAlertMessage(`Apakah Anda yakin ingin menghapus ${item.product.name} dari keranjang?`);
    setAlertConfirmFn(() => () => {
      updateQty(originalIdx, -item.quantity);
      setIsAlertOpen(false);
      setAlertConfirmFn(undefined);
    });
    setIsAlertOpen(true);
  };

  const handleLogout = () => {
    setAlertTitle('Konfirmasi Logout');
    setAlertMessage('Apakah Anda yakin ingin keluar dari sistem kasir?');
    setAlertConfirmFn(() => async () => {
      try {
        await fetch('/api/users', { method: 'DELETE' });
      } catch (err) {
        console.error('Logout error:', err);
      }
      setCurrentUser(null);
      localStorage.removeItem('hk_pos_user');
      setIsLoginOpen(true);
      setIsAlertOpen(false);
      setAlertConfirmFn(undefined);
    });
    setIsAlertOpen(true);
  };

  const [shiftSummary, setShiftSummary] = useState<ShiftSummary>({
    cashierName: currentUser?.name || 'Kasir',
    startTime: '08:00',
    endTime: '20:30',
    totalTransactions: 0,
    grossSales: 0,
    totalDiscount: 0,
    netSales: 0,
    taxCollected: 0,
    serviceCollected: 0,
    paymentBreakdown: {
      cash: 0,
      edcBca: 0,
      edcMandiri: 0,
      transfer: 0,
      qris: 0,
      shopee: 0,
      tokopedia: 0,
    },
    expenses: 0,
    cashToDeposit: 0,
    cashInDrawer: 0,
    voidCount: 0,
    voidTotalAmount: 0,
  });

  const fetchShiftSummary = async () => {
    try {
      const res = await fetch(`/api/reports/shift-summary?cashierName=${encodeURIComponent(currentUser?.name || 'Kasir')}`);
      const json = await res.json();
      if (json.success && json.data) {
        setShiftSummary(json.data);
      }
    } catch (err) {
      console.error('Failed to fetch shift summary:', err);
    }
  };

  const [isFetchingSummary, setIsFetchingSummary] = useState(false);

  const handleOpenSummaryModal = async () => {
    setIsFetchingSummary(true);
    await fetchShiftSummary();
    setIsFetchingSummary(false);
    setIsSummaryModalOpen(true);
  };

  const isDark = theme === 'dark';

  return (
    <div className={`h-screen w-screen flex flex-col font-sans overflow-hidden select-none transition-colors duration-200 ${isDark ? 'bg-[#1e1e1e] text-slate-100' : 'bg-[#f0f0f0] text-slate-900'}`}>
      {/* TOP NAVIGATION TOOLBAR */}
      <header className={`h-12 border-b flex items-center justify-between shrink-0 shadow-sm text-sm font-semibold px-4 ${isDark ? 'border-slate-800 bg-[#2d2d2d] text-white' : 'border-slate-300 bg-[#e0e0e0] text-slate-800'}`}>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 text-amber-600">
            <FileText className="w-4 h-4" />
            <span className="font-bold">Mode {isOverrideGrosir1 ? 'Grosir' : isOlshop ? 'Olshop' : 'Retail'}</span>
          </div>

          {/* ⚡ OVERRIDE SEMUA KE GROSIR 1 TOGGLE */}
          <button
            onClick={handleToggleOverrideGrosir1}
            className={`cursor-pointer px-3 py-1 rounded-lg text-xs font-black flex items-center gap-1.5 transition-all ${
              isOverrideGrosir1
                ? 'bg-amber-600 text-white ring-2 ring-amber-400 shadow-md animate-pulse'
                : isDark ? 'bg-slate-700 text-slate-300 hover:bg-slate-600' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
            title="Semua barang harga Grosir 1 (reseller), perlu PIN"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Override Grosir 1</span>
            {isOverrideGrosir1 && <span className="text-[10px] bg-amber-900 px-1 rounded font-mono">ON</span>}
          </button>

          {/* MODE OLSHOP TOGGLE: retail price for any qty */}
          <button
            onClick={handleToggleOlshop}
            className={`cursor-pointer px-3 py-1 rounded-lg text-xs font-black flex items-center gap-1.5 transition-all ${
              isOlshop
                ? 'bg-orange-600 text-white ring-2 ring-orange-400 shadow-md'
                : isDark ? 'bg-slate-700 text-slate-300 hover:bg-slate-600' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
            title="Pesanan online (Shopee dll): selalu harga retail, aturan grosir tidak dipakai"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Mode Olshop</span>
            {isOlshop && <span className="text-[10px] bg-orange-900 px-1 rounded font-mono">ON</span>}
          </button>
        </div>

        <div className="flex items-center gap-4 text-slate-500">
          {/* Member / Customer Button */}
          <button
            onClick={() => setIsMemberModalOpen(true)}
            className={`cursor-pointer flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
              selectedCustomer
                ? 'bg-blue-600 text-white shadow-xs'
                : isDark ? 'bg-slate-700 text-slate-200 hover:bg-slate-600' : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
            }`}
            title="Pilih Pelanggan / Member (F8)"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span className="max-w-[120px] truncate">{selectedCustomer ? `${selectedCustomer.name} (${selectedCustomer.discountPercent}%)` : 'Member (F8)'}</span>
          </button>

          {/* Settings Button */}
          <button
            onClick={() => setIsSettingsModalOpen(true)}
            className={`cursor-pointer flex items-center gap-1.5 hover:text-sky-500 transition-colors ${isDark ? 'text-slate-300' : 'text-slate-600'}`}
            title="Pengaturan Kasir & Printer"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden md:inline text-xs font-semibold">Pengaturan</span>
          </button>

          {/* Laporan (F10) */}
          <button 
            onClick={handleOpenSummaryModal}
            disabled={isFetchingSummary}
            className={`cursor-pointer flex items-center gap-1.5 hover:text-emerald-500 transition-colors disabled:opacity-50 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}
            title="Laporan Kasir (F10)"
          >
            {isFetchingSummary ? <RefreshCw className="w-4 h-4 animate-spin" /> : <TrendingUp className="w-4 h-4" />}
            <span className="hidden md:inline text-xs font-semibold">{isFetchingSummary ? 'Memuat...' : 'Laporan'}</span>
          </button>

          {/* Cashier Badge */}
          <button
            onClick={() => setIsLoginOpen(true)}
            className={`cursor-pointer flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${
              currentUser
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-600 border border-amber-500/30'
            }`}
            title="Klik untuk info sesi kasir"
          >
            <UserIcon className="w-3.5 h-3.5" />
            <span>{currentUser?.name || 'Login Kasir'}</span>
          </button>

          <span className="hidden lg:inline text-xs font-mono">{currentTime ? currentTime.toLocaleTimeString('id-ID') : '...'}</span>

          <button onClick={handleLogout} className="cursor-pointer flex items-center gap-1 text-rose-500 hover:text-rose-600 transition-colors text-xs font-bold">
            <span>X</span> Keluar
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE GRID */}
      <div className="flex-1 flex overflow-hidden">
        {/* LEFT COLUMN: MAIN POS TABLE */}
        <div className={`flex-1 flex flex-col min-w-0 border-r ${isDark ? 'border-slate-700 bg-[#1e1e1e]' : 'border-slate-300 bg-[#f9fafb]'}`}>
          <div className={`p-4 flex justify-between items-start border-b ${isDark ? 'border-slate-700' : 'border-slate-300'}`}>
            <div className="flex flex-col gap-4">
              <div className="text-xs text-slate-500 font-semibold flex items-center gap-2">
                <span>No. Transaksi <span className="text-amber-600 ml-1">{activeTransactionNo || 'New Transaction'}</span></span>
                {isOverrideGrosir1 && (
                  <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-black">
                    OVERRIDE GROSIR 1 AKTIF{resellerName && ` · ${resellerName}`}
                  </span>
                )}
                {isOlshop && (
                  <span className="px-2 py-0.5 rounded bg-orange-500 text-white text-[10px] font-black">
                    MODE OLSHOP AKTIF · HARGA RETAIL
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-400">#</span>
                <input 
                  type="number" 
                  value={scanQty}
                  onChange={(e) => setScanQty(Math.max(1, parseInt(e.target.value) || 1))}
                  className={`w-12 border rounded px-2 py-1 text-sm text-center outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-800'}`} 
                />
                <span className="text-sm font-semibold text-slate-400 ml-4">Barcode :</span>
                <div className="relative">
                  <input 
                    ref={searchInputRef}
                    type="text" 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Scan / Ketik nama barang..."
                    className={`w-80 border rounded px-3 py-1.5 text-sm outline-none transition-colors ${isDark ? 'bg-amber-900/20 border-amber-500/50 focus:bg-slate-800 text-slate-200' : 'bg-yellow-50 border-yellow-200 focus:bg-white focus:border-amber-500 text-slate-900'} ${isScanning ? 'opacity-70' : ''}`} 
                  />
                  {isScanning && (
                    <div className="absolute right-2 top-1/2 transform -translate-y-1/2">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                    </div>
                  )}

                  {/* Search Results Dropdown */}
                  {searchQuery.trim().length > 0 && products.length > 0 && (
                    <div className={`absolute top-full left-0 mt-1 w-[28rem] max-w-[calc(100vw-2rem)] rounded-xl border shadow-2xl z-40 max-h-72 overflow-y-auto ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
                      {products.map((p) => (
                        <div
                          key={p.id}
                          onClick={() => {
                            addToCart(p);
                            setSearchQuery('');
                          }}
                          className={`p-2.5 border-b last:border-b-0 cursor-pointer flex justify-between items-center gap-3 transition-colors ${
                            isDark ? 'border-slate-800 hover:bg-slate-800' : 'border-slate-100 hover:bg-slate-100'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-xs">{p.name}</div>
                            <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                              <span className={`text-[10px] font-mono ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{p.barcode}</span>
                              {/* Solid, larger stock badge: the faint grey text was hard to read on the cashier screen */}
                              <span
                                className={`px-1.5 py-0.5 rounded text-xs font-bold whitespace-nowrap ${
                                  p.stock > 0 ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
                                }`}
                              >
                                Stok: {p.stock}
                              </span>
                            </div>
                          </div>
                          {/* Grosir 1-3 under the retail price, like the old item lookup grid (Komplain Kasir #4) */}
                          <div className="shrink-0 text-right font-mono">
                            <div className="text-xs font-bold text-emerald-600">Rp {p.priceRetail.toLocaleString('id-ID')}</div>
                            {[p.priceGrosir1, p.priceGrosir2, p.priceGrosir3].some((g) => g > 0) && (
                              <div className={`text-[10px] whitespace-nowrap ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                                {[p.priceGrosir1, p.priceGrosir2, p.priceGrosir3]
                                  .map((g, i) => (g > 0 ? `G${i + 1} ${g.toLocaleString('id-ID')}` : null))
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-400 font-bold uppercase">Total Akhir Tagihan</div>
              <div className={`text-[3.5rem] leading-none font-medium tabular-nums tracking-tighter ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                {grandTotal.toLocaleString('id-ID')}
              </div>
            </div>
          </div>
          
          <div className="flex-1 overflow-auto">
            <table className="w-full text-sm text-left">
              <thead className={`sticky top-0 z-10 ${isDark ? 'bg-[#2d2d2d] text-slate-300' : 'bg-[#e0e0e0] text-slate-700'}`}>
                <tr>
                  <th className={`px-4 py-2 font-semibold border-r ${isDark ? 'border-slate-700' : 'border-slate-300'} w-1/2`}>Barang</th>
                  <th className={`px-4 py-2 font-semibold border-r ${isDark ? 'border-slate-700' : 'border-slate-300'} text-center w-24`}>Stok</th>
                  <th className={`px-4 py-2 font-semibold border-r ${isDark ? 'border-slate-700' : 'border-slate-300'} text-center w-28`}>Qty (#)</th>
                  <th className={`px-4 py-2 font-semibold border-r ${isDark ? 'border-slate-700' : 'border-slate-300'} text-right w-36`}>Harga @unit</th>
                  <th className={`px-4 py-2 font-semibold border-r ${isDark ? 'border-slate-700' : 'border-slate-300'} text-right w-32`}>Harga Total</th>
                  <th className="px-4 py-2 font-semibold text-center w-28">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {activeCartItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-24 text-center">
                      <div className="flex flex-col items-center justify-center text-slate-400">
                        <div className={`p-4 rounded-full mb-3 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                          <ShoppingCart className="w-8 h-8 opacity-50" />
                        </div>
                        <p className="text-sm font-medium text-slate-500">Belum ada barang di keranjang</p>
                        <p className="text-xs text-slate-400 mt-1">Scan barcode atau ketik nama barang di kotak pencarian</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  activeCartItems.map((item, idx) => {
                    const originalIdx = cart.indexOf(item);
                    return (
                      <tr key={idx} className={`border-b ${isDark ? 'border-slate-700' : 'border-slate-200'} ${idx % 2 === 0 ? (isDark ? 'bg-[#1e1e1e]' : 'bg-white') : (isDark ? 'bg-[#1a1a1a]' : 'bg-slate-50')}`}>
                        <td className={`px-4 py-2.5 border-r font-medium ${isDark ? 'border-slate-700 text-sky-400' : 'border-slate-200 text-sky-700'}`}>
                          <div className="flex items-center gap-2">
                            <span>{item.product.name}</span>
                            {item.priceType !== 'retail' && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${
                                item.priceType === 'override_grosir1'
                                  ? 'bg-amber-600 text-white'
                                  : item.priceType === 'grosir3'
                                  ? 'bg-purple-600 text-white'
                                  : item.priceType === 'grosir2'
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-emerald-600 text-white'
                              }`}>
                                {item.priceType === 'override_grosir1' ? 'OVR G1' : item.priceType}
                              </span>
                            )}
                          </div>
                          {item.memo && (
                            <div className="text-[11px] text-amber-600 dark:text-amber-400 italic mt-0.5">
                              * Catatan: {item.memo}
                            </div>
                          )}
                        </td>
                        <td className={`px-4 py-2.5 border-r text-center font-medium ${isDark ? 'border-slate-700 text-sky-400' : 'border-slate-200 text-sky-700'}`}>{item.product.stock}</td>
                        <td className={`px-2 py-2.5 border-r text-center font-medium ${isDark ? 'border-slate-700 text-sky-400' : 'border-slate-200 text-sky-700'}`}>
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => updateQty(originalIdx, -1)}
                              className="cursor-pointer w-6 h-6 rounded flex items-center justify-center bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-black text-xs transition-colors"
                              title="Kurangi Qty (-)"
                            >
                              -
                            </button>
                            <QtyInput
                              value={item.quantity}
                              onCommit={(qty) => {
                                // Typed qty is absolute; diff against the latest cart, a scan may have changed it
                                const current = cartRef.current[originalIdx]?.quantity;
                                if (current !== undefined) updateQty(originalIdx, qty - current);
                              }}
                              onDone={() => searchInputRef.current?.focus()}
                              className={isDark ? 'border-slate-600' : 'border-slate-300'}
                            />
                            <button
                              onClick={() => updateQty(originalIdx, 1)}
                              className="cursor-pointer w-6 h-6 rounded flex items-center justify-center bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-black text-xs transition-colors"
                              title="Tambah Qty (+)"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className={`px-4 py-2.5 border-r text-right font-medium ${isDark ? 'border-slate-700 text-sky-400' : 'border-slate-200 text-sky-700'}`}>
                          <div>{item.selectedPrice.toLocaleString('id-ID')}</div>
                          {(item.discount || 0) > 0 && (
                            <div className="text-[11px] text-rose-500 font-bold">Pot. -{(item.discount || 0).toLocaleString('id-ID')}</div>
                          )}
                        </td>
                        <td className={`px-4 py-2.5 border-r text-right font-medium ${isDark ? 'border-slate-700 text-sky-400' : 'border-slate-200 text-sky-700'}`}>{lineTotal(item).toLocaleString('id-ID')}</td>
                        <td className="px-2 py-2.5 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => withPin('PIN Potongan per Barang', () => setDiscountItem(item))}
                              className={`cursor-pointer p-1.5 rounded-md hover:bg-emerald-500/20 transition-colors ${(item.discount || 0) > 0 ? 'text-rose-500' : 'text-emerald-600'}`}
                              title="Potongan per barang (perlu PIN)"
                            >
                              <Tag className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setMemoItem(item)}
                              className="cursor-pointer p-1.5 rounded-md hover:bg-amber-500/20 text-amber-500 transition-colors"
                              title="Catatan / Memo Item"
                            >
                              <FileText className="w-4 h-4" />
                            </button>
                            <button 
                              onClick={() => setVoidItem(item)}
                              className="cursor-pointer p-1.5 rounded-md hover:bg-rose-500/20 text-rose-500 transition-colors"
                              title="Batalkan Item (Void dengan PIN)"
                            >
                              <ShieldAlert className="w-4 h-4" />
                            </button>
                            <button 
                              onClick={() => handleConfirmRemoveItem(item, originalIdx)}
                              className="cursor-pointer p-1.5 rounded-md hover:bg-slate-500/20 text-slate-400 hover:text-slate-600 transition-colors"
                              title="Hapus langsung"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIGHT COLUMN: RECEIPT & DISCOUNTS & PAYMENT */}
        <div className={`w-[360px] flex flex-col p-4 shadow-inner border-l ${isDark ? 'bg-[#2a2a2a] border-slate-900' : 'bg-[#d1d5db] border-slate-300'}`}>
          <div className={`flex-1 flex flex-col shadow-sm border font-mono text-xs ${isDark ? 'bg-[#1a1a1a] border-slate-600 text-slate-300' : 'bg-white border-slate-300 text-slate-800'}`}>
            <div className="flex-1 overflow-auto">
              <table className="w-full text-left">
                <thead className={`border-b-2 ${isDark ? 'border-slate-600' : 'border-slate-800'}`}>
                  <tr>
                    <th className="py-2 pl-2 pr-1 w-8 text-center">#</th>
                    <th className="py-2 px-1">Barang</th>
                    <th className="py-2 pl-1 pr-2 text-right">Sub Total</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Same rows as the printed receipt (Luki, 23 Nov: the potongan must show before printing, like
                      the old screen): retail price, then "-- Potongan Reseller / Diskon N" and manual potongan */}
                  {activeCartItems.map((item, idx) => (
                    <React.Fragment key={idx}>
                      <tr className="align-top">
                        <td className="pt-1.5 pl-2 pr-1 text-center">{item.quantity}</td>
                        <td className="pt-1.5 px-1 pr-2 leading-tight">
                          <div>{item.product.name}</div>
                          {(item.quantity > 1 || grosirSaving(item) > 0 || manualSaving(item) > 0) && (
                            <div className="text-[10px] opacity-70">@ {retailUnit(item).toLocaleString('id-ID')}</div>
                          )}
                        </td>
                        <td className="pt-1.5 pl-1 pr-2 text-right">{grossLine(item).toLocaleString('id-ID')}</td>
                      </tr>
                      {grosirSaving(item) > 0 && (
                        <tr className="text-amber-600">
                          <td />
                          <td className="px-1 text-[11px]">-- {grosirSavingLabel(item)}</td>
                          <td className="pl-1 pr-2 text-right">-{grosirSaving(item).toLocaleString('id-ID')}</td>
                        </tr>
                      )}
                      {manualSaving(item) > 0 && (
                        <tr className="text-amber-600">
                          <td />
                          <td className="px-1 text-[11px]">-- Potongan @ {(item.discount || 0).toLocaleString('id-ID')}</td>
                          <td className="pl-1 pr-2 text-right">-{manualSaving(item).toLocaleString('id-ID')}</td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            
            {/* Calculation summary */}
            <div className={`mt-auto border-t-2 p-2.5 font-bold space-y-1 ${isDark ? 'border-slate-600' : 'border-slate-800'}`}>
              <div className="flex justify-between">
                <span>Subtotal ({activeCartItems.length} Jenis)</span>
                <span>Rp {rawSubtotal.toLocaleString('id-ID')}</span>
              </div>

              {memberDiscountAmount > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Diskon Member ({memberDiscountPercent}%)</span>
                  <span>-Rp {memberDiscountAmount.toLocaleString('id-ID')}</span>
                </div>
              )}

              {calculatedManualDiscount > 0 && (
                <div className="flex justify-between text-amber-600">
                  <span>Diskon Manual ({manualDiscountType === 'PERCENT' ? `${manualDiscountValue}%` : 'Nominal'})</span>
                  <span>-Rp {calculatedManualDiscount.toLocaleString('id-ID')}</span>
                </div>
              )}

              <div className="flex justify-between text-sm font-black pt-1 border-t border-slate-300 dark:border-slate-700">
                <span>Total Tagihan</span>
                <span>Rp {grandTotal.toLocaleString('id-ID')}</span>
              </div>
            </div>
          </div>

          {/* 🏷️ MANUAL DISCOUNT CONTROLS */}
          <div className={`mt-3 p-3 rounded-xl border text-xs ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-white border-slate-300 shadow-sm'}`}>
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold flex items-center gap-1">
                <Percent className="w-3.5 h-3.5 text-amber-500" />
                <span>Diskon Nota Manual</span>
              </span>
              <div className="flex rounded-lg overflow-hidden border border-slate-400">
                <button
                  onClick={() => setManualDiscountType('NOMINAL')}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                    manualDiscountType === 'NOMINAL' ? 'bg-amber-500 text-slate-950' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  Rp
                </button>
                <button
                  onClick={() => setManualDiscountType('PERCENT')}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                    manualDiscountType === 'PERCENT' ? 'bg-amber-500 text-slate-950' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  %
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 mb-2">
              <div>
                <label className="block text-[10px] text-slate-500 font-semibold mb-0.5">
                  {manualDiscountType === 'PERCENT' ? 'Persen Diskon (1-100)' : 'Nominal Diskon (Rp)'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={manualDiscountType === 'PERCENT' ? 100 : rawSubtotal}
                  value={manualDiscountValue || ''}
                  onChange={(e) => setManualDiscountValue(parseFloat(e.target.value) || 0)}
                  placeholder="0"
                  className={`w-full px-2 py-1 rounded border font-bold text-xs outline-none ${
                    isDark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label className="block text-[10px] text-slate-500 font-semibold mb-0.5">
                  Alasan Diskon {manualDiscountValue > 0 ? '*' : ''}
                </label>
                <input
                  type="text"
                  value={manualDiscountReason}
                  onChange={(e) => setManualDiscountReason(e.target.value)}
                  placeholder="Wajib jika ada diskon"
                  className={`w-full px-2 py-1 rounded border text-xs outline-none ${
                    manualDiscountValue > 0 && !manualDiscountReason.trim()
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                      : isDark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
              </div>
            </div>

            {manualDiscountValue > 0 && !manualDiscountReason.trim() && (
              <div className="text-[10px] font-bold text-rose-500">
                * Alasan diskon wajib diisi untuk keamanan audit transaksi.
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <button 
                onClick={() => {
                  if (lastReceiptData) setIsReceiptOpen(true);
                  else {
                    setAlertTitle('Perhatian');
                    setAlertMessage('Belum ada transaksi sebelumnya untuk dicetak ulang.');
                    setAlertConfirmFn(undefined);
                    setIsAlertOpen(true);
                  }
                }}
                className={`cursor-pointer flex-1 py-3 rounded text-sm font-semibold border flex justify-center items-center gap-2 shadow-sm transition-colors ${isDark ? 'bg-slate-700 hover:bg-slate-600 text-slate-200 border-slate-600' : 'bg-[#e5e7eb] hover:bg-[#d1d5db] text-slate-800 border-slate-400'}`}>
                <FileLock className="w-4 h-4 text-amber-500" />
                Reprint Bill
              </button>
              <button 
                onClick={openPayment}
                disabled={activeCartItems.length === 0 || !isManualDiscountValid}
                className={`cursor-pointer flex-1 py-3 rounded text-sm font-semibold border flex justify-center items-center gap-2 shadow-sm transition-colors ${
                  activeCartItems.length > 0 && isManualDiscountValid
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                    : isDark ? 'bg-slate-700 text-slate-500 border-slate-600' : 'bg-slate-200 text-slate-400 border-slate-300'
                } disabled:opacity-50`}
              >
                <Banknote className="w-4 h-4 text-white" />
                Payment (F9)
              </button>
            </div>

            <button 
              onClick={handleClearCart}
              disabled={activeCartItems.length === 0}
              className="mt-1 w-full cursor-pointer bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white py-2 rounded text-sm font-semibold border border-rose-600 flex justify-center items-center gap-2 shadow-sm transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              Batal
            </button>
          </div>
        </div>
      </div>

      {/* MODALS */}
      <LoginModal
        isOpen={isLoginOpen}
        onClose={currentUser ? () => setIsLoginOpen(false) : undefined}
        onSelectUser={(user) => {
          setCurrentUser(user);
          setIsLoginOpen(false);
          setTimeout(() => searchInputRef.current?.focus(), 100);
        }}
        currentUser={currentUser}
        onLogout={handleLogout}
      />
      <MemberValidationModal
        isOpen={isMemberModalOpen}
        isDark={isDark}
        selectedCustomer={selectedCustomer}
        onClose={() => setIsMemberModalOpen(false)}
        onSelectCustomer={(cust) => setSelectedCustomer(cust)}
      />
      <ItemMemoModal
        isOpen={!!memoItem}
        isDark={isDark}
        item={memoItem}
        onClose={() => setMemoItem(null)}
        onSaveMemo={handleSaveMemo}
      />
      <VoidReasonModal
        isOpen={!!voidItem}
        isDark={isDark}
        item={voidItem}
        onClose={() => setVoidItem(null)}
        onConfirmVoid={handleConfirmVoid}
      />
      <PinModal
        isOpen={!!pinRequest}
        isDark={isDark}
        title={pinRequest?.title || 'PIN Otorisasi'}
        askName={pinRequest?.askName}
        onClose={() => setPinRequest(null)}
        onSuccess={(pin, name) => pinRequest?.onSuccess(pin, name)}
      />
      {discountItem && (
        <ItemDiscountModal
          isDark={isDark}
          item={discountItem}
          onClose={() => setDiscountItem(null)}
          onSave={(discount) => handleSaveItemDiscount(discountItem, discount)}
        />
      )}
      <CashierSummaryModal
        isOpen={isSummaryModalOpen}
        isDark={isDark}
        currentUser={currentUser}
        summary={shiftSummary}
        onClose={() => setIsSummaryModalOpen(false)}
        isConnected={isConnected}
        onPrintText={printText}
      />
      <SettingsModal
        isOpen={isSettingsModalOpen}
        isDark={isDark}
        settings={posSettings}
        onClose={() => setIsSettingsModalOpen(false)}
        onSaveSettings={(newSet) => setPosSettings(newSet)}
        isConnected={isConnected}
        onConnectPrinter={connectPrinter}
        onDisconnectPrinter={disconnectPrinter}
      />
      <PaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        totalAmount={grandTotal}
        onSubmit={handleCheckout}
        onFinish={() => {
          setIsPaymentModalOpen(false);
          setIsReceiptOpen(true);
        }}
        isDark={isDark}
      />
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => {
          setIsReceiptOpen(false);
          setCart([]); 
          setCashPaid(''); 
          setPaymentMethod('CASH');
          setVoucherCode('');
          setSelectedCustomer(null);
        }}
        cart={lastReceiptData?.cart || []}
        cashierName={currentUser?.displayName || currentUser?.name || 'Kasir'}
        cashPaid={lastReceiptData?.cashPaid || 0}
        invoiceNo={lastReceiptData?.invoiceNo || lastInvoiceNo}
        storeInfo={posSettings}
        isDark={isDark}
        isReprint={!!lastReceiptData}
        orderType={lastReceiptData?.orderType || 'Retail'}
        customer={lastReceiptData?.customer}
        paymentMethod={lastReceiptData?.paymentMethod}
        discountAmount={lastReceiptData?.discountAmount}
        taxAmount={lastReceiptData?.taxAmount}
        serviceAmount={lastReceiptData?.serviceAmount}
        saleDate={lastReceiptData?.saleDate}
        resellerName={lastReceiptData?.resellerName}
        isConnected={isConnected}
        onPrintText={printText}
      />
      <AlertDialog
        isOpen={isAlertOpen}
        onClose={() => setIsAlertOpen(false)}
        title={alertTitle}
        message={alertMessage}
        onConfirm={alertConfirmFn}
        isDark={isDark}
      />
    </div>
  );
}
