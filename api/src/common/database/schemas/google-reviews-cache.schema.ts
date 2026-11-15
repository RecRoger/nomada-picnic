import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type GoogleReviewsCacheDocument = HydratedDocument<GoogleReviewsCache>;

export interface ICachedReview {
  authorName?: string;
  authorPhoto?: string;
  rating: number;
  text?: string;
  relativePublishTimeDescription?: string;
  publishTime?: string;
}

/**
 * Caché de las reseñas de Google Places. Cada llamada a Places con el campo
 * `reviews` se factura en el SKU más caro (Enterprise + Atmosphere), así que
 * se guarda acá y se refresca como mucho una vez por semana.
 */
@Schema({
  timestamps: true,
  collection: 'google_reviews_cache',
})
export class GoogleReviewsCache {
  @Prop({ type: String, required: true, unique: true })
  placeId: string;

  @Prop({ type: [Object], default: [] })
  reviews: ICachedReview[];

  @Prop({ type: Date, required: true })
  fetchedAt: Date;
}

export const GoogleReviewsCacheSchema = SchemaFactory.createForClass(GoogleReviewsCache);
