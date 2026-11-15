import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Router, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ICartAdditional, ICost, IPicnicBooking, IPicnicPackage, IPlace } from '@shared/interfaces';

declare const gtag: Function;

/** Item con el formato de ecommerce de GA4. */
export interface IGaItem {
  item_id: string;
  item_name: string;
  item_category: 'package' | 'additional' | 'place';
  item_category2?: string;
  item_variant?: string;
  price: number;
  quantity: number;
}

/** Datos del pago guardados antes de redirigir a Mercado Pago, para el `purchase` de la confirmación. */
interface IPendingPurchase {
  items: IGaItem[];
  value: number;
  payment_type: string;
  payment_option: string;
  amount_paid: number;
}

/** Todos los montos del sistema están en USD; el selector de moneda es solo visual. */
const CURRENCY = 'USD';
const PENDING_PURCHASE_KEY = 'nomada_ga_pending_purchase';
const SENT_PURCHASES_KEY = 'nomada_ga_sent_purchases';

@Injectable({
  providedIn: 'root'
})
export class AnalyticsService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly trackingId = environment.gmId;

  public init(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    this.loadScripts();

    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event: NavigationEnd) => {
        gtag('config', this.trackingId, {
          page_path: event.urlAfterRedirects,
        });
      });
  }

  private loadScripts(): void {
    const gScript = this.document.createElement('script');
    gScript.async = true;
    gScript.src = `https://www.googletagmanager.com/gtag/js?id=${this.trackingId}`;
    this.document.head.appendChild(gScript);

    const inlineScript = this.document.createElement('script');
    inlineScript.text = `
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      gtag('config', '${this.trackingId}', { send_page_view: false });
    `;
    this.document.head.appendChild(inlineScript);
  }

  public logEvent(eventName: string, eventParams: Record<string, any> = {}): void {
    if (isPlatformBrowser(this.platformId) && typeof gtag === 'function') {
      gtag('event', eventName, eventParams);
    }
  }

  // --- Constructores de items GA4 ---

  public packageItem(pkg: IPicnicPackage, price = pkg.minPrice ?? 0, minGuests?: number, maxGuests?: number): IGaItem {
    return {
      item_id: pkg._id ?? pkg.name,
      item_name: pkg.name,
      item_category: 'package',
      ...(minGuests && maxGuests ? { item_variant: `${minGuests}-${maxGuests} invitados` } : {}),
      price: this.round(price),
      quantity: 1,
    };
  }

  public additionalItem(cost: ICost, quantity = 1): IGaItem {
    return {
      item_id: cost._id ?? cost.name,
      item_name: cost.name,
      item_category: 'additional',
      item_category2: cost.type,
      price: this.round(cost.finalPrice ?? 0),
      quantity,
    };
  }

  public placeItem(place: IPlace): IGaItem {
    return {
      item_id: place._id ?? place.name,
      item_name: place.name,
      item_category: 'place',
      price: 0,
      quantity: 1,
    };
  }

  public cartItems(booking: IPicnicBooking | null, additionals: ICartAdditional[]): IGaItem[] {
    const items: IGaItem[] = [];
    if (booking?.package) {
      items.push(this.packageItem(booking.package, booking.basePrice ?? 0, booking.minGuests, booking.maxGuests));
    }
    return items.concat(additionals.map((add) => this.additionalItem(add.cost, add.quantity)));
  }

  // --- Eventos de ecommerce ---

  public viewItem(item: IGaItem): void {
    this.logEcommerce('view_item', [item]);
  }

  public addToCart(item: IGaItem): void {
    this.logEcommerce('add_to_cart', [item]);
  }

  public removeFromCart(item: IGaItem): void {
    this.logEcommerce('remove_from_cart', [item]);
  }

  public viewCart(items: IGaItem[]): void {
    this.logEcommerce('view_cart', items);
  }

  public beginCheckout(items: IGaItem[]): void {
    this.logEcommerce('begin_checkout', items);
  }

  public addShippingInfo(items: IGaItem[], params: Record<string, any> = {}): void {
    this.logEcommerce('add_shipping_info', items, params);
  }

  public addPaymentInfo(items: IGaItem[], paymentType: string, paymentOption: string): void {
    this.logEcommerce('add_payment_info', items, { payment_type: paymentType, payment_option: paymentOption });
  }

  /** Reserva creada en el backend, con cualquier método de pago (antes de pagar en MP o al coordinar por WhatsApp). */
  public bookingCreated(items: IGaItem[], paymentType: string, paymentOption: string, amountDueNow: number): void {
    this.logEcommerce('booking_created', items, {
      payment_type: paymentType,
      payment_option: paymentOption,
      amount_due_now: this.round(amountDueNow),
    });
  }

  /** Guarda los datos del pago antes de redirigir a Mercado Pago, para usarlos en `trackPurchaseOnce`. */
  public savePendingPurchase(items: IGaItem[], paymentType: string, paymentOption: string, amountPaid: number): void {
    const pending: IPendingPurchase = {
      items,
      value: this.itemsValue(items),
      payment_type: paymentType,
      payment_option: paymentOption,
      amount_paid: this.round(amountPaid),
    };
    this.writeStorage(PENDING_PURCHASE_KEY, pending);
  }

  /**
   * Envía `purchase` tras un pago aprobado de Mercado Pago. Usa los datos guardados en
   * `savePendingPurchase` (o los items de respaldo si no existen) y no lo repite si el
   * usuario recarga o vuelve a la confirmación de la misma reserva.
   */
  public trackPurchaseOnce(transactionId: string, fallbackItems: IGaItem[]): void {
    const sent = this.readStorage<string[]>(SENT_PURCHASES_KEY) ?? [];
    if (sent.includes(transactionId)) {
      return;
    }

    const pending = this.readStorage<IPendingPurchase>(PENDING_PURCHASE_KEY);
    const items = pending?.items?.length ? pending.items : fallbackItems;
    if (!items.length) {
      return;
    }

    this.logEcommerce('purchase', items, {
      transaction_id: transactionId,
      ...(pending ? {
        payment_type: pending.payment_type,
        payment_option: pending.payment_option,
        amount_paid: pending.amount_paid,
      } : {}),
    });

    this.writeStorage(SENT_PURCHASES_KEY, [...sent, transactionId].slice(-20));
    this.removeStorage(PENDING_PURCHASE_KEY);
  }

  private logEcommerce(eventName: string, items: IGaItem[], params: Record<string, any> = {}): void {
    this.logEvent(eventName, {
      currency: CURRENCY,
      value: this.itemsValue(items),
      items,
      ...params,
    });
  }

  private itemsValue(items: IGaItem[]): number {
    return this.round(items.reduce((sum, item) => sum + item.price * item.quantity, 0));
  }

  /** `finalPrice` se calcula con porcentajes en el backend y llega con ruido (ej. 22.9999). */
  private round(amount: number): number {
    return Math.round(amount * 100) / 100;
  }

  // --- localStorage (solo navegador; nunca debe romper el flujo de compra) ---

  private readStorage<T>(key: string): T | null {
    if (!isPlatformBrowser(this.platformId)) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) as T : null;
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: unknown): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { }
  }

  private removeStorage(key: string): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.removeItem(key);
    } catch { }
  }
}
