import { BikeModel } from '../bike/BikeModel.js';
import { DirtBikeModel } from './DirtBikeModel.js';
import { TruckModel } from './TruckModel.js';
import { RoadBikeModel } from './RoadBikeModel.js';
import { bikeById } from '../gameplay/Catalog.js';

/**
 * Builds the right 3D model for any vehicle in the catalog.
 * Every model has the same interface: root, update(dt, bike), dispose().
 */
export function createVehicleModel(bikeId, colors) {
  const item = bikeById(bikeId);
  switch (item.type) {
    case 'moto':
      return new DirtBikeModel(colors);
    case 'road':
      return new RoadBikeModel(colors);
    case 'truck':
      return new TruckModel(colors, item.id === 'titan' ? 'trophy' : 'jeep');
    default:
      return new BikeModel(colors);
  }
}
