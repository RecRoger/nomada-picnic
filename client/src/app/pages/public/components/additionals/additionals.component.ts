import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { AdditionalDialogComponent } from '@components/additional-dialog/additional-dialog.component';
import { TranslatePipe } from '@ngx-translate/core';
import { CostsService } from '@services/costs.service';
import { CostsTypes } from '@shared/enums';
import { ICartAdditional, ICost } from '@shared/interfaces';
import { ApiImageUrlPipe } from '@pipes/api-image-url.pipe';
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { debounceTime, distinctUntilChanged, filter, map } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { normalizeString } from 'src/app/core/functions/search';
import { CartService } from '@services/cart.service';
import { LoaderComponent } from '@components/loader/loader.component';
import { SeoService } from '@services/seo.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { urlParameter } from 'src/app/core/functions/url-parameter';
import { AppleEmojiPipe } from '@pipes/aple-emoji.pipe';
import { AnalyticsService } from '@services/analytics.service';
import { CustomCurrencyPipe } from '@pipes/custom-currency.pipe';
import { CurrencySelectorComponent } from '@components/currency-selector/currency-selector.component';
import { CurrencyService } from '@services/currency.service';
import { MOST_SELL_TAG } from '@constants/important-tags';

@Component({
  selector: 'app-additionals',
  imports: [
    CommonModule,
    TranslatePipe,
    MatButtonModule,
    MatIconModule,
    CurrencySelectorComponent,
    CustomCurrencyPipe,
    ApiImageUrlPipe,
    FormsModule,
    ReactiveFormsModule,
    LoaderComponent,
    AppleEmojiPipe,
    RouterLink
  ],
  templateUrl: './additionals.component.html',
  styleUrl: './additionals.component.scss'
})
export class AdditionalsComponent implements OnInit {
  private static lastListScrollY = 0;

  private readonly platformId = inject(PLATFORM_ID);

  public rememberScroll(): void {
    if (isPlatformBrowser(this.platformId)) {
      AdditionalsComponent.lastListScrollY = window.scrollY;
    }
  }

  protected readonly fb = inject(FormBuilder)

  protected readonly cartService = inject(CartService)

  private readonly currencyService = inject(CurrencyService);

  protected readonly isUsd = computed(() => this.currencyService.currentCurrency() === 'USD');

  private costService = inject(CostsService)

  public filteredList: ICost[] = this.costService.getAllAdditionalCostsSnapshot() ?? []

  public filterForm = this.fb.group({
    keyword: '',
    costType: 'all',
    tags: [['']],
  })

  public additionalsList: ICost[] = this.costService.getAllAdditionalCostsSnapshot() ?? []

  public typesList: string[] = [
    'all',
    CostsTypes.FOOD,
    CostsTypes.FURNITURE,
    // CostsTypes.DRINKS,
    CostsTypes.ADDITIONAL,
  ];

  public tagList: string[] = [];

  public showTags = false;

  public readonly MOST_SELLED = MOST_SELL_TAG

  readonly dialog = inject(MatDialog);

  private readonly destroyRef = inject(DestroyRef)

  private readonly seoService = inject(SeoService);

  private readonly analyticsService = inject(AnalyticsService);

  private readonly router = inject(Router)

  private readonly route = inject(ActivatedRoute);

  private dialogRef: MatDialogRef<AdditionalDialogComponent> | null = null;

  ngOnInit(): void {
    this.seoService.setSeoData({
      url: 'additionals',
      page: 'ADDITIONALS',
    })
    this.getAdditionals()
    this.setFilters();
  }

  public getItemUrl(name: string): string {
    return `/additionals/${urlParameter(name)}`
  }

  public checkAdditionalParam(): void {
    this.route.params.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      if (params['name']) {
        const name = params['name'];
        const selectedAdditonal = this.additionalsList.find(additional => urlParameter(additional.name) === name)
        if (selectedAdditonal) {
          this.openModal(selectedAdditonal);
        } else {
          this.router.navigate(['/additionals'], {
            state: { preventScrollTop: true }
          })
        }
      } else if (this.dialogRef) {
        this.dialogRef.close();
        this.dialogRef = null;
      }
    });
  }

  public selectCategory(id: string): void {
    this.analyticsService.logEvent('filter_items', { filter_type: 'category', filter_value: id || 'all' });
    this.filterForm.get('costType')?.setValue(id || 'all');
  }

  public toggleTag(tag: string): void {
    const current: string[] = this.filterForm.get('tags')?.value || [];
    this.analyticsService.logEvent('filter_items', { filter_type: 'tag', filter_value: tag, active: !current.includes(tag) });
    if (current.includes(tag)) {
      this.filterForm.get('tags')?.setValue(current.filter(t => t !== tag));
    } else {
      this.filterForm.get('tags')?.setValue([...current, tag]);
    }
  }

  public openModal(additional: ICost): void {
    const scrollYAtOpen = AdditionalsComponent.lastListScrollY;
    this.seoService.setSeoData({
      url: `additionals/${urlParameter(additional?.name)}`,
      page: 'ADDITIONAL',
      title: `${additional?.name}`,
      description: additional?.meta || additional?.description
    })
    this.analyticsService.viewItem(this.analyticsService.additionalItem(additional))
    this.dialogRef = this.dialog.open(AdditionalDialogComponent, {
      data: additional,
      width: '1000px',
      maxWidth: '90vw',
      height: 'auto',
      panelClass: 'nomada-additional-dialog-panel',
      autoFocus: false,
      restoreFocus: false,
    });

    this.dialogRef.afterClosed().subscribe(result => {
      if (result) {
        const cartAdditionals = this.cartService.additionals()
        const cartItem = cartAdditionals.find((item: ICartAdditional) => item.cost._id === additional._id)
        if (cartItem) {
          if (additional.multipleAllowed) {
            this.cartService.updateAdditionalQuantity(additional._id!, cartItem.quantity + result)
          } else {
            this.cartService.openCart()
          }
        } else {
          this.cartService.addAdditional(additional, result)
        }
      }
      this.router.navigate([`/additionals`], {
        state: { preventScrollTop: true }
      });
      this.seoService.setSeoData({
        url: 'additionals',
        page: 'ADDITIONALS',
      })
      if (isPlatformBrowser(this.platformId)) {
        setTimeout(() => window.scrollTo(0, scrollYAtOpen), 10);
      }
    });
  }


  private getAdditionals(): void {
    this.costService.getAllAdditionalCostsCached().subscribe((list) => {
      this.additionalsList = list
      const rawTags = this.additionalsList.flatMap(additional => additional.tags);
      this.tagList = Array.from(new Set(rawTags)) as string[];
      this.filterCosts()
      this.checkAdditionalParam()
    })
  }

  private setFilters(): void {
    this.filterForm.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(_ => {
        this.filterCosts()
      })

    this.filterForm.get('keyword')?.valueChanges.pipe(
      debounceTime(1000),
      map((value) => (value || '').trim()),
      filter((value) => value.length >= 3),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((searchTerm) => {
      this.analyticsService.logEvent('search', { search_term: searchTerm })
    })
  }

  private filterCosts(): void {
    const typeValue: string = this.filterForm.get('costType')?.value || this.typesList[0]
    const keyValue: string = this.filterForm.get('keyword')?.value || ''
    const tagsValues: string[] = this.filterForm.get('tags')?.value || []

    if (!typeValue.length && !keyValue) {
      this.filteredList = this.additionalsList
    } else {
      if (typeValue != this.typesList[0]) {
        this.filteredList = this.additionalsList.filter(cost => cost.type == typeValue)
      } else {
        this.filteredList = this.additionalsList
      }
      if (keyValue.trim() != '') {
        const normalizedKey = normalizeString(keyValue)
        this.filteredList = this.filteredList.filter(cost => {
          const normalizedItem = normalizeString(cost.name);
          return normalizedItem.includes(normalizedKey);
        })
      }
    }
    const rawTags = this.filteredList.flatMap(additional => additional.tags)
      .sort((a, b) => {
        if (a === this.MOST_SELLED) return -1;
        if (b === this.MOST_SELLED) return 1;
        return a?.localeCompare(b || '') || 0;
      });
    this.tagList = Array.from(new Set(rawTags)) as string[];

    if (tagsValues.length > 1) {
      const selectedTagsSet = new Set(tagsValues);
      this.filteredList = this.filteredList.filter(item =>
        item.tags && item.tags.some(tag => selectedTagsSet.has(tag))
      );
    }
  }
}
