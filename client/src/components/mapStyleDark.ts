import type { MapStyleElement } from 'react-native-maps';

// Google's night map, tuned to the app's near-black concourse (#0F0F0E) with muted labels.
export const darkMapStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#171716' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8a82' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0f0f0e' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#3a3a36' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#b8b8b0' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#1e1e1c' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#18221a' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2a2a27' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#1a1a18' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3a3a35' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#9a9a92' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#22221f' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0b1518' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#4a5a5e' }] },
];
