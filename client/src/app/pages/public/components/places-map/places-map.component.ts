import { CommonModule, isPlatformBrowser, NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, inject, OnInit, PLATFORM_ID, signal, ViewEncapsulation } from '@angular/core';
import { GoogleMap, GoogleMapsModule, MapAdvancedMarker } from '@angular/google-maps';
import { MAT_FORMS_MODULES } from '@constants/material-modules';
import { TranslatePipe } from '@ngx-translate/core';
import { MapsService } from '@services/maps.service';
import { PlacesService } from '@services/places.service';
import { PlacesTypes } from '@shared/enums';
import { IPlace } from '@shared/interfaces';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Observable, of, shareReplay, tap } from 'rxjs';
import { MAP_OPTIONS } from '@constants/map-options';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { PlaceDialogComponent } from '@components/place-dialog/place-dialog.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiImageUrlPipe } from '@pipes/api-image-url.pipe';
import { RECOMENDED_TAG } from '@constants/important-tags';
import { normalizeString } from 'src/app/core/functions/search';
import { AppleEmojiPipe } from '@pipes/aple-emoji.pipe';
import { CartService } from '@services/cart.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LoaderComponent } from '@components/loader/loader.component';
import { SeoService } from '@services/seo.service';
import { urlParameter } from 'src/app/core/functions/url-parameter';
import { AnalyticsService } from '@services/analytics.service';


@Component({
  selector: 'app-places-map',
  imports: [
    CommonModule,
    TranslatePipe,
    GoogleMapsModule,
    GoogleMap,
    MapAdvancedMarker,
    MatIconModule,
    ...MAT_FORMS_MODULES,
    ApiImageUrlPipe,
    MatAutocompleteModule,
    ReactiveFormsModule,
    AppleEmojiPipe,
    NgTemplateOutlet,
    LoaderComponent,
    RouterLink
  ],
  templateUrl: './places-map.component.html',
  styleUrl: './places-map.component.scss',
  encapsulation: ViewEncapsulation.None,
})
export class PlacesMapComponent implements OnInit {

  protected readonly mapService = inject(MapsService)

  protected readonly fb = inject(FormBuilder)

  protected readonly placesService = inject(PlacesService)

  public activeTab = signal<'list' | 'map'>('list');

  public mapOptions: google.maps.MapOptions = MAP_OPTIONS;

  public markers: any = [];

  public placesList: IPlace[] = [];

  public filteredList: IPlace[] = [];

  public options: string[] = [];

  public tagList: string[] = []

  public filteredOptions: Observable<string[]> = of([])

  public filterForm = this.fb.group({
    keyword: '',
    tags: [['']],
  })

  public places$ = this.placesService.getPlacesCached(PlacesTypes.PUBLIC)
    .pipe(
      tap(resp => {
        this.placesList = resp
        this.filteredList = this.placesList
        if (resp.length) {
          this.options = this.placesList.map(place => place.name)
          const rawTags = this.placesList.flatMap(place => place.tags);
          this.tagList = Array.from(new Set(rawTags)) as string[];
          this.setMarkers()
          this.filterCosts()
          this.checkPlaceParam()
        }
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    )

  public readonly recomendedTag = RECOMENDED_TAG

  public highlightedIds: string[] = []

  private readonly cartService = inject(CartService)

  private readonly router = inject(Router)

  private readonly route = inject(ActivatedRoute);

  private readonly destroyRef = inject(DestroyRef)

  readonly dialog = inject(MatDialog);

  private platformId = inject(PLATFORM_ID);

  private readonly seoService = inject(SeoService);

  private readonly analyticsService = inject(AnalyticsService);

  private dialogRef: MatDialogRef<PlaceDialogComponent> | null = null;

  async ngOnInit(): Promise<void> {
    this.seoService.setSeoData({
      url: 'places',
      page: 'PLACES',
    })
    this.setFilters()
    if (isPlatformBrowser(this.platformId)) {
      if (typeof google !== 'undefined' && google.maps) {
        await google.maps.importLibrary('marker');
      }
    }
  }


  public getItemUrl(name: string): string {
    return `/places/${urlParameter(name)}`
  }

  public checkPlaceParam(): void {
    this.route.params.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      if (params['name']) {
        const name = params['name'];
        const selectedPlace = this.placesList.find(place => urlParameter(place.name) === name)
        if (selectedPlace) {
          this.openModal(selectedPlace);
        } else {
          this.router.navigate(['/places'], {
            state: { preventScrollTop: true }
          })
        }
      } else if (this.dialogRef) {
        this.dialogRef.close();
        this.dialogRef = null;
      }
    });
  }

  public toggleTag(tag: string): void {
    const current: string[] = this.filterForm.get('tags')?.value || [];
    if (current.includes(tag)) {
      this.filterForm.get('tags')?.setValue(current.filter(t => t !== tag));
    } else {
      this.filterForm.get('tags')?.setValue([...current, tag]);
    }
  }

  public setTab(tab: "map" | "list"): void {
    this.activeTab.set(tab);
    window.scrollTo({
      top: 0,
      behavior: 'auto'
    });
  }

  // public checkPlace(id: string): void {
  //   const place = this.placesList.find(place => place._id === id)
  //   this.location.replaceState(`/places/${urlParameter(place?.name)}`)
  //   this.openModal(place)
  // }

  public openModal(place?: IPlace): void {
    this.seoService.setSeoData({
      url: `places/${urlParameter(place?.name)}`,
      page: 'PLACE',
      title: `Picnics en ${place?.name}`,
      description: place?.meta || place?.description
    })
    if (place) {
      this.analyticsService.viewItem(this.analyticsService.placeItem(place))
    }
    this.dialogRef = this.dialog.open(PlaceDialogComponent, {
      data: place,
      width: '1200px',
      maxWidth: '90vw',
      height: 'auto',
      autoFocus: false,
      restoreFocus: false,
    });

    this.dialogRef.afterClosed().subscribe(result => {
      if (result) {
        this.cartService.updateBookingDetails({
          place
        })
        // Los lugares no tienen precio: se miden con un evento propio, no como producto del carrito.
        this.analyticsService.logEvent('select_place', {
          place_id: place?._id,
          place_name: place?.name,
        })
        this.router.navigate(['/picnics'])
      } else {
        this.router.navigate(['/places'], {
          state: { preventScrollTop: true }
        })
        this.seoService.setSeoData({
          url: 'places',
          page: 'PLACES',
        })
      }
    });
  }

  private setMarkers(): void {
    this.markers = this.placesList.filter(place => place.location?.lat && place.location?.lng).map(place => ({
      position: { lat: Number(place.location?.lat) || 0, lng: Number(place.location?.lng) || 0 },
      label: place.name,
      id: place._id,
    }));
  }

  private setFilters(): void {
    this.filterForm.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(_ => {
        this.filterCosts()
      })
  }

  private filterCosts(): void {
    const keyValue: string = this.filterForm.get('keyword')?.value || ''
    const tagsValues: string[] = this.filterForm.get('tags')?.value || []

    if (!keyValue) {
      this.filteredList = this.placesList
    } else {
      if (keyValue.trim() != '') {
        const normalizedKey = normalizeString(keyValue)
        this.filteredList = this.filteredList.filter(cost => {
          const normalizedItem = normalizeString(cost.name);
          return normalizedItem.includes(normalizedKey);
        })
      }
    }
    if (tagsValues.length > 1) {
      const selectedTagsSet = new Set(tagsValues);
      this.filteredList = this.filteredList.filter(item =>
        item.tags && item.tags.some(tag => selectedTagsSet.has(tag))
      );
    }
    this.highlightedIds = this.filteredList.map(place => place._id || '')
  }
}
