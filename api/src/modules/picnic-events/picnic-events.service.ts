import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PicnicEvent, PicnicEventDocument } from 'src/common/database/schemas/picnic-events.schema';
import { GoogleReviewsCache, GoogleReviewsCacheDocument, ICachedReview } from 'src/common/database/schemas/google-reviews-cache.schema';
import { PicnicEventDto } from 'src/common/models/picnic-events.dto';

const REVIEWS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class PicnicEventsService {
  private readonly logger = new Logger(PicnicEventsService.name);

  private readonly placeId = process.env['GOOGLE_PLACE_ID'];

  private readonly apiKey = process.env['GOOGLE_MAPS_API_KEY'];

  private memoryCache: { reviews: ICachedReview[]; fetchedAt: Date } | null = null;

  private inFlightReviews: Promise<ICachedReview[]> | null = null;

  constructor(
    @InjectModel(PicnicEvent.name)
    private readonly eventModel: Model<PicnicEventDocument>,
    @InjectModel(GoogleReviewsCache.name)
    private readonly reviewsCacheModel: Model<GoogleReviewsCacheDocument>,
  ) { }

  async findEvents(query: string): Promise<PicnicEventDto[]> {
    this.logger.log('[findEvents]');
    try {
      const events: any = await this.eventModel.find().populate('recomendedAditionals').lean().exec();

      return events.map(event => ({
        ...event,
        recomendedAditionals: event.recomendedAditionals
          .map(additional => query == 'full' ? additional.name : additional._id)
      })) as unknown as PicnicEventDto[];
    } catch (err) {
      this.logger.error(` - Error finding Events: ${err.message}`, err.stack);
      throw new Error('Error al consultar eventos');
    }
  }

  async create(eventDto: PicnicEventDto): Promise<PicnicEventDto> {
    this.logger.log('[create]', eventDto.name);
    try {
      const createEvent = new this.eventModel(eventDto);
      const newEvent = (await createEvent.save()) as unknown as PicnicEventDto;
      this.logger.log('[event created]')

      return newEvent
    } catch (err) {
      this.logger.error(` - Error creating Package: ${err.message}`, err.stack);
      throw new Error('Error al crear el paquete');
    }
  }

  async update(id: string, eventDto: Partial<PicnicEventDto>): Promise<PicnicEventDto> {
    this.logger.log(`[update]`, `id: ${id}`);
    try {
      if (!Types.ObjectId.isValid(id)) {
        throw new NotFoundException(`El ID '${id}' no es un ObjectId válido`);
      }
      const updatedEvent = await this.eventModel
        .findByIdAndUpdate(id, { $set: eventDto }, { new: true })
        .exec();

      if (!updatedEvent) {
        throw new NotFoundException(`Paquete de picnic con ID '${id}' no encontrado`);
      }
      this.logger.log('[event updated]')

      return { ...updatedEvent, recomendedAditionals: [] };
    } catch (err) {
      this.logger.error(` - Error updateing Event: ${err.message}`, err.stack);
      throw new Error('Error al guardar el Evento');
    }
  }

  async delete(id: string): Promise<boolean> {
    this.logger.log(`[delete]`, `id: ${id}`);
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`El ID '${id}' no es un ObjectId válido`);
    }
    const result = await this.eventModel.findByIdAndDelete(id).exec();
    if (!result) {
      throw new NotFoundException(`Evento con ID '${id}' no encontrado`);
    }
    return true;
  }

  /**
   * Reseñas de Google con caché en dos niveles (memoria + Mongo), refrescadas como
   * mucho una vez por semana. Cada llamada a Places con `reviews` se factura en el
   * SKU Enterprise + Atmosphere; sin caché, cada visita a la home era una llamada paga.
   */
  async getReviews(): Promise<ICachedReview[]> {
    if (this.memoryCache && this.isFresh(this.memoryCache.fetchedAt)) {
      return this.memoryCache.reviews;
    }
    // Varios requests simultáneos en la misma instancia comparten una sola carga.
    if (!this.inFlightReviews) {
      this.inFlightReviews = this.loadReviews().finally(() => {
        this.inFlightReviews = null;
      });
    }
    return this.inFlightReviews;
  }

  private async loadReviews(): Promise<ICachedReview[]> {
    if (!this.placeId || !this.apiKey) {
      throw new Error('Faltan GOOGLE_PLACE_ID o GOOGLE_MAPS_API_KEY para consultar las reseñas');
    }

    // Mongo sobrevive a los arranques en frío de Cloud Run y se comparte entre instancias.
    const cached = await this.reviewsCacheModel.findOne({ placeId: this.placeId }).lean().exec();
    if (cached && this.isFresh(cached.fetchedAt)) {
      this.memoryCache = { reviews: cached.reviews, fetchedAt: cached.fetchedAt };
      return cached.reviews;
    }

    let reviews: ICachedReview[];
    try {
      reviews = await this.fetchGoogleReviews();
    } catch (err) {
      if (cached) {
        this.logger.error(
          `[getReviews] Falló Google, se sirve la caché vencida del ${cached.fetchedAt.toISOString()}: ${err.message}`,
          err.stack,
        );
        this.memoryCache = { reviews: cached.reviews, fetchedAt: cached.fetchedAt };
        return cached.reviews;
      }
      throw err;
    }

    const fetchedAt = new Date();
    this.memoryCache = { reviews, fetchedAt };
    try {
      await this.reviewsCacheModel
        .findOneAndUpdate({ placeId: this.placeId }, { reviews, fetchedAt }, { upsert: true })
        .exec();
    } catch (err) {
      // La llamada ya se pagó: se devuelven las reseñas igual y quedan en memoria.
      this.logger.error(`[getReviews] No se pudo guardar la caché en Mongo: ${err.message}`, err.stack);
    }
    return reviews;
  }

  private async fetchGoogleReviews(): Promise<ICachedReview[]> {
    this.logger.log('[getReviews] Consultando Google Places (llamada facturable)');
    const url = `https://places.googleapis.com/v1/places/${this.placeId}?fields=reviews&key=${this.apiKey}&languageCode=es`;

    const response = await fetch(url, {
      headers: {
        'X-Goog-LanguageCode': 'es',
      },
    });

    if (!response.ok) {
      throw new Error(`Error obteniendo reseñas de Google: ${response.statusText}`);
    }

    const data = await response.json();
    this.logger.log(`[getReviews] total count: ${data.reviews?.length}`);
    const reviews: ICachedReview[] = (data.reviews || [])
      .filter((review: any) => review.rating >= 4)
      .filter((review: any) => review.text?.text && review.text.text.trim().length > 0)
      .map((review: any) => ({
        authorName: review.authorAttribution?.displayName,
        authorPhoto: review.authorAttribution?.photoUri,
        rating: review.rating,
        text: review.originalText?.text,
        relativePublishTimeDescription: review.relativePublishTimeDescription,
        publishTime: review.publishTime,
      }));
    this.logger.log(`[getReviews] count: ${reviews.length}`);
    return reviews;
  }

  private isFresh(fetchedAt: Date): boolean {
    return Date.now() - new Date(fetchedAt).getTime() < REVIEWS_TTL_MS;
  }
}