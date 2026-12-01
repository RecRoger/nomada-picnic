import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormControl, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DATE_LOCALE, MatNativeDateModule, provideNativeDateAdapter } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatFormField, MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { CostsService } from '@services/costs.service';
import { EventsService } from '@services/events.service';
import { PackagesService } from '@services/packages.service';
import { PlacesService } from '@services/places.service';
import { IPicnicEditionResult } from '@services/picnics.service';
import { DRINKS_MAP, PAYMENT_METHODS_MAP } from '@shared/const';
import { BookingStatus, PaymentMethods, PaymentTypes, PlacesTypes } from '@shared/enums';
import { IPicnicDetail } from '@shared/interfaces/picnic-detail.interface';
import { map } from 'rxjs';

/** Rango de invitados con su precio base, como los grupos que ve el cliente en la web. */
interface IGuestGroup {
  key: string;
  minGuests: number;
  maxGuests: number;
  price: number;
}

/** Adicional de la reserva en edición. `unitPrice` es el guardado al reservar o, si es nuevo, el precio actual. */
interface IEditableAdditional {
  costId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  multipleAllowed: boolean;
  isNew: boolean;
}

@Component({
  selector: 'app-picnic-edition-dialog',
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatIcon,
    MatFormField,
    MatDatepickerModule,
    MatNativeDateModule,
    MatSelectModule,
    MatInputModule,
  ],
  templateUrl: './picnic-edition-dialog.component.html',
  styleUrl: './picnic-edition-dialog.component.scss',
  providers: [
    provideNativeDateAdapter(),
    { provide: MAT_DATE_LOCALE, useValue: 'es-ES' },
  ]
})
export class PicnicEditionDialogComponent implements OnInit {
  readonly dialogRef = inject(MatDialogRef<PicnicEditionDialogComponent>);
  readonly fb = inject(FormBuilder);
  private readonly packagesService = inject(PackagesService);
  private readonly placesService = inject(PlacesService);
  private readonly eventsService = inject(EventsService);
  private readonly costsService = inject(CostsService);

  readonly picnic = inject<IPicnicDetail>(MAT_DIALOG_DATA);

  public minDate = new Date(new Date().setDate(new Date().getDate() + 2));
  public maxDate = new Date(new Date().setFullYear(new Date().getFullYear() + 1));

  public PAY_TYPES = Object.keys(PaymentTypes) as (keyof typeof PaymentTypes)[];
  /** Valores del enum (lo que se guarda, ej. 'MERCADO_PAGO'), no sus claves ('MP'). */
  public PAY_METHODS = Object.values(PaymentMethods).map((value) => ({ value, label: PAYMENT_METHODS_MAP[value] ?? value }));
  public BOOKING_STATUS = Object.keys(BookingStatus) as (keyof typeof BookingStatus)[];

  public DOLLAR_VALUE = 1530

  readonly currentGroupKey = `${this.picnic.minGuest}-${this.picnic.maxGuest}`;

  /** Catálogo de adicionales (muebles, bebidas, adicionales y comida) para agregar a la reserva. */
  readonly additionalsCatalog = toSignal(this.costsService.getAllAdditionalCostsCached(), { initialValue: [] });

  private readonly initialAdditionals: IEditableAdditional[] = (this.picnic.additionals || []).map((add) => ({
    costId: add.cost?._id ?? '',
    name: add.cost?.name ?? 'Adicional',
    // Reservas viejas pueden no tener unitPrice guardado.
    unitPrice: add.unitPrice ?? (add.quantity ? add.totalPrice / add.quantity : 0),
    quantity: add.quantity,
    multipleAllowed: true,
    isNew: false,
  }));

  readonly additionals = signal<IEditableAdditional[]>(this.initialAdditionals);

  /** `multipleAllowed` no viene en la reserva: se completa con el catálogo cuando carga. */
  readonly additionalsView = computed(() => {
    const catalog = this.additionalsCatalog();
    return this.additionals().map((add) => {
      const cost = catalog.find((c) => c._id === add.costId);
      return { ...add, multipleAllowed: cost ? !!cost.multipleAllowed : add.multipleAllowed };
    });
  });

  readonly additionalsTotal = computed(() => this.additionals().reduce((sum, add) => sum + add.unitPrice * add.quantity, 0));

  readonly additionalsChanged = computed(() => {
    const current = this.additionals();
    return current.length !== this.initialAdditionals.length
      || current.some((add) => this.initialAdditionals.find((i) => i.costId === add.costId)?.quantity !== add.quantity);
  });

  /** Controles para agregar un adicional; van fuera de `form` para no afectar su validez. */
  readonly newAdditionalControl = new FormControl<string | null>(null);
  readonly newQuantityControl = new FormControl<number>(1, { nonNullable: true });
  private readonly newAdditionalId = toSignal(this.newAdditionalControl.valueChanges, { initialValue: null });
  readonly newAdditionalCost = computed(() => this.additionalsCatalog().find((c) => c._id === this.newAdditionalId()));

  readonly guestGroups = signal<IGuestGroup[]>([]);

  /** Lugares de la reserva; los BASIC son zonas de tarifa, no lugares reales. */
  readonly places = toSignal(
    this.placesService.getPlaces().pipe(map((places) => places.filter((place) => place.type !== PlacesTypes.BASIC))),
    { initialValue: [] },
  );

  readonly events = toSignal(this.eventsService.getEventsCached(), { initialValue: [] });

  readonly drinkOptions = Object.entries(DRINKS_MAP).map(([value, label]) => ({ value, label }));

  public form = this.fb.group({
    eventDate: [new Date(this.picnic.eventDate), Validators.required],
    eventTime: [this.picnic.eventTime, Validators.required],
    priceGroup: [this.currentGroupKey, Validators.required],
    placeId: [this.picnic.place?._id ?? null],
    eventId: [this.picnic.event?._id ?? null],
    clientInfo: this.fb.group({
      name: [this.picnic.clientInfo.name],
      lastname: [this.picnic.clientInfo.lastname],
      email: [this.picnic.clientInfo.email],
      phone: [this.picnic.clientInfo.phone],
      boardMessage: [this.picnic.clientInfo.boardMessage],
      honoredName: [this.picnic.clientInfo.honoredName],
      giftDrinks: [this.picnic.clientInfo.giftDrinks ?? []],
      comments: [this.picnic.clientInfo.comments],
      tyc: [this.picnic.clientInfo.tyc],
      policy: [this.picnic.clientInfo.policy],
    }),
    depositAmount: [this.picnic.depositAmount, Validators.required],
    paidAmount: [this.picnic.paidAmount],
    paymentOption: [this.picnic.paymentOption, Validators.required],
    paymentMethod: [this.picnic.paymentMethod, Validators.required],
    status: [this.picnic.status, Validators.required],
  })

  private readonly selectedGroupKey = toSignal(this.form.controls.priceGroup.valueChanges, { initialValue: this.currentGroupKey });

  private readonly paidAmount = toSignal(this.form.controls.paidAmount.valueChanges, { initialValue: this.picnic.paidAmount });

  /**
   * Montos que va a guardar el backend si cambia el rango de invitados o los adicionales
   * (mismo cálculo: precio del rango + adicionales; seña 50%; el abonado no cambia).
   * `null` si no cambió nada de eso: en ese caso los montos no se recalculan.
   */
  readonly preview = computed(() => {
    const key = this.selectedGroupKey();
    const group = this.guestGroups().find((g) => g.key === key);
    const guestsChanged = !!group && key !== this.currentGroupKey;
    if (!guestsChanged && !this.additionalsChanged()) {
      return null;
    }
    const basePrice = guestsChanged ? group!.price : this.picnic.basePrice;
    const total = basePrice + this.additionalsTotal();
    const paid = this.paidAmount() || 0;
    return {
      total,
      deposit: total * 0.5,
      paid,
      pending: Math.max(0, total - paid),
    };
  });

  private readonly previewTotal = computed(() => this.preview()?.total ?? null);

  constructor() {
    // Si cambian los montos, la seña pasa al 50% del nuevo total (igual que guarda el backend).
    // Depende solo del total, así no pisa una seña editada a mano al cambiar otros campos.
    effect(() => {
      const total = this.previewTotal();
      this.form.controls.depositAmount.setValue(total === null ? this.picnic.depositAmount : total * 0.5);
    });
  }

  async ngOnInit(): Promise<void> {
    this.loadGuestGroups();
    await this.getDolar()
  }

  async getDolar() {
    await fetch('https://dolarapi.com/v1/dolares/oficial')
      .then(response => response.json())
      .then(data => {
        this.DOLLAR_VALUE = data.venta
      });
  }

  public groupLabel(group: IGuestGroup): string {
    const guests = group.minGuests === group.maxGuests ? `${group.minGuests}` : `${group.minGuests}–${group.maxGuests}`;
    // El rango actual muestra el precio con el que se reservó, no el de la configuración de hoy.
    return group.key === this.currentGroupKey
      ? `${guests} personas — US$ ${this.picnic.basePrice} (actual)`
      : `${guests} personas — US$ ${group.price}`;
  }

  public changeQuantity(costId: string, delta: number): void {
    this.additionals.update((list) => list.map((add) =>
      add.costId === costId ? { ...add, quantity: Math.max(1, add.quantity + delta) } : add));
  }

  public removeAdditional(costId: string): void {
    this.additionals.update((list) => list.filter((add) => add.costId !== costId));
  }

  /** Agrega el adicional elegido; si ya está en la lista, suma la cantidad. */
  public addAdditional(): void {
    const cost = this.newAdditionalCost();
    if (!cost?._id) {
      return;
    }
    const quantity = cost.multipleAllowed ? Math.max(1, Math.floor(this.newQuantityControl.value || 1)) : 1;
    this.additionals.update((list) => {
      const existing = list.find((add) => add.costId === cost._id);
      if (existing) {
        return list.map((add) => add.costId === cost._id
          ? { ...add, quantity: cost.multipleAllowed ? add.quantity + quantity : 1 }
          : add);
      }
      return [...list, {
        costId: cost._id!,
        name: cost.name,
        unitPrice: cost.finalPrice ?? 0,
        quantity,
        multipleAllowed: !!cost.multipleAllowed,
        isNew: true,
      }];
    });
    this.newAdditionalControl.setValue(null);
    this.newQuantityControl.setValue(1);
  }

  public save(): void {
    const { priceGroup, placeId, eventId, ...rest } = this.form.getRawValue();
    const group = this.guestGroups().find((g) => g.key === priceGroup);
    const result: IPicnicEditionResult = {
      ...rest,
      clientInfo: rest.clientInfo as Record<string, unknown>,
      placeId: placeId ?? undefined,
      eventId: eventId ?? undefined,
      minGuest: group?.minGuests ?? this.picnic.minGuest,
      maxGuest: group?.maxGuests ?? this.picnic.maxGuest,
      // Solo se envían si cambiaron; el backend usa costId y cantidad y recalcula los precios.
      additionals: this.additionalsChanged()
        ? this.additionals().map((add) => ({
          costId: add.costId,
          quantity: add.quantity,
          unitPrice: add.unitPrice,
          totalPrice: add.unitPrice * add.quantity,
        }))
        : undefined,
    };
    this.dialogRef.close(result);
  }

  private loadGuestGroups(): void {
    const packageId = this.picnic.package?._id;
    const currentGroup: IGuestGroup = {
      key: this.currentGroupKey,
      minGuests: this.picnic.minGuest,
      maxGuests: this.picnic.maxGuest,
      price: this.picnic.basePrice,
    };
    if (!packageId) {
      this.guestGroups.set([currentGroup]);
      return;
    }
    this.packagesService.getPackagePricesCached(packageId).subscribe((prices) => {
      const groups: IGuestGroup[] = prices.map((p) => ({
        key: `${p.minGuests}-${p.maxGuests}`,
        minGuests: p.minGuests,
        maxGuests: p.maxGuests,
        price: p.price,
      }));
      // Si la configuración del paquete cambió desde la reserva, el rango guardado puede no
      // coincidir con ningún grupo actual: se agrega para que quede seleccionado sin recalcular.
      if (!groups.some((g) => g.key === this.currentGroupKey)) {
        groups.unshift(currentGroup);
      }
      this.guestGroups.set(groups);
    });
  }
}
