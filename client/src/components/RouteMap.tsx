import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cubicBezier,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import type MapViewType from 'react-native-maps';
import type { LatLng } from 'react-native-maps';
import { darkMapStyle } from '@/components/mapStyleDark';
import { useTheme } from '@/context/ThemeContext';
import type { Place } from '@/services/cabApps';
import { fonts } from '@/theme/type';

/** Another member of the group, live on the map while the group meets up. */
export type RiderMarker = { id: string; initial: string; latitude: number; longitude: number };

/** The shortest stop order for everyone in the cab, from the server once the cab is booked. */
export type RouteStop = {
  userId: string;
  firstName: string | null;
  isMe: boolean;
  kind: 'pickup' | 'drop';
  name: string;
  latitude: number;
  longitude: number;
};
export type RoutePlan = { stops: RouteStop[]; line: [number, number][]; meters: number };

// Until GPS answers, show India rather than the middle of the ocean.
const INDIA = { latitude: 22.5937, longitude: 78.9629, latitudeDelta: 25, longitudeDelta: 25 };

// The release build loads every screen in Node (react-native-web) to make its route manifest,
// where the native map can't load, so on web there is no map.
const Maps: typeof import('react-native-maps') | null =
  Platform.OS === 'web' ? null : require('react-native-maps'); // eslint-disable-line @typescript-eslint/no-require-imports

const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);
// markers settle in from slightly above, so a new pick reads as "placed here"
const appear = (fromY: number) =>
  ({
    animationName: {
      from: { opacity: 0, transform: [{ translateY: fromY }, { scale: 0.9 }] },
      to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    },
    animationDuration: '280ms',
    animationTimingFunction: EASE_OUT,
  }) as const;

function Appear({ fromY, children }: { fromY: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  return <Animated.View style={reduced ? null : appear(fromY)}>{children}</Animated.View>;
}

function PickupDot() {
  const { colors } = useTheme();
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), -1, false);
  }, [pulse]);

  const ring = useAnimatedStyle(() => ({
    opacity: 0.55 * (1 - pulse.value),
    transform: [{ scale: 1 + pulse.value * 1.6 }],
  }));

  return (
    <View style={styles.dotWrap}>
      <Animated.View style={[styles.ring, { backgroundColor: colors.accent }, ring]} />
      <View style={[styles.dot, { backgroundColor: colors.accent, borderColor: colors.accentInk }]} />
    </View>
  );
}

// the drop is the coach chart's maroon square, so it can never be mistaken for the pickup dot
function DropPin() {
  const { colors } = useTheme();
  return (
    <View style={[styles.pin, { backgroundColor: colors.coach, borderColor: colors.coachInk }]}>
      <View style={[styles.pinCore, { backgroundColor: colors.coachInk }]} />
    </View>
  );
}

// someone else's stop (a rider asking to join): an outlined maroon square, so it reads as "not ours yet"
function ExtraPin() {
  const { colors } = useTheme();
  return <View style={[styles.extra, { borderColor: colors.coach, backgroundColor: colors.card }]} />;
}

// a stop on the planned route, numbered in visit order: pickups in the pickup yellow, drops in the drop maroon
function StopPin({ n, kind }: { n: number; kind: 'pickup' | 'drop' }) {
  const { colors } = useTheme();
  const pickup = kind === 'pickup';
  return (
    <View
      style={[
        styles.stop,
        pickup
          ? { backgroundColor: colors.accent, borderColor: colors.accentInk, borderRadius: 13 }
          : { backgroundColor: colors.coach, borderColor: colors.coachInk, borderRadius: 4 },
      ]}
    >
      <Text style={[styles.stopText, { color: pickup ? colors.accentInk : colors.coachInk }]}>{n}</Text>
    </View>
  );
}

// a group member: their initial on a black tile, like the member list
function RiderPin({ initial }: { initial: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.rider, { backgroundColor: colors.plate, borderColor: colors.card }]}>
      <Text style={[styles.riderText, { color: colors.plateInk }]}>{initial}</Text>
    </View>
  );
}

const at = (p: { latitude: number; longitude: number }): LatLng => ({ latitude: p.latitude, longitude: p.longitude });

// A custom-view marker. Android draws it as a bitmap, so it re-draws only while `tracksViewChanges` is on:
// on for a moment after it moves (so the appear animation shows), or always for a live view like the pulse.
function Pin({ point, live, children }: { point: LatLng; live?: boolean; children: ReactNode }) {
  const key = `${point.latitude},${point.longitude}`;
  // the position whose drawing has settled; a new position redraws until its timer settles it
  const [settled, setSettled] = useState<string | null>(null);
  const tracking = settled !== key;
  useEffect(() => {
    const t = setTimeout(() => setSettled(key), 600);
    return () => clearTimeout(t);
  }, [key]);
  if (!Maps) return null;
  return (
    <Maps.Marker coordinate={point} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={live || tracking}>
      {children}
    </Maps.Marker>
  );
}

export function RouteMap({ pickup, destination, extra, riders, route, bottomInset }: {
  pickup: Place | null;
  destination: Place | null;
  /** The planned stop order: drawn along the roads with numbered stops, in place of the pickup and drop. */
  route?: RoutePlan | null;
  /** An extra stop to show and fit in view, e.g. a requester's drop. */
  extra?: Place | null;
  /** Group members' live positions. */
  riders?: RiderMarker[];
  /** Height of whatever covers the bottom of the map, so the route stays in the visible part. */
  bottomInset: number;
}) {
  const { colors, scheme } = useTheme();
  const map = useRef<MapViewType>(null);

  useEffect(() => {
    const edgePadding = { top: 90, left: 56, right: 56, bottom: bottomInset + 48 };
    if (route) {
      const points = [...route.stops, ...(extra ? [extra] : [])].map(at);
      map.current?.fitToCoordinates(points, { edgePadding, animated: true });
    } else if (pickup && destination) {
      const points = (extra ? [pickup, destination, extra] : [pickup, destination]).map(at);
      map.current?.fitToCoordinates(points, { edgePadding, animated: true });
    } else if (pickup || destination) {
      map.current?.animateCamera({ center: at((pickup ?? destination)!), zoom: 15 }, { duration: 1400 });
    }
  }, [pickup, destination, extra, route, bottomInset]);

  if (!Maps) return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]} />;
  const { default: MapView, Polyline, PROVIDER_GOOGLE } = Maps;
  const line = route
    ? route.line.map(([longitude, latitude]) => ({ latitude, longitude }))
    : pickup && destination
      ? [at(pickup), at(destination)]
      : null;

  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      provider={PROVIDER_GOOGLE}
      customMapStyle={scheme === 'dark' ? darkMapStyle : []}
      initialRegion={INDIA}
      mapPadding={{ top: 0, left: 0, right: 0, bottom: bottomInset }}
      toolbarEnabled={false}
      rotateEnabled={false}
      pitchEnabled={false}
      showsCompass={false}
    >
      {line ? (
        <>
          {/* the route is drawn like rail track: a pale bed under a solid maroon line */}
          <Polyline coordinates={line} strokeColor={colors.card} strokeWidth={9} lineCap="round" lineJoin="round" />
          <Polyline coordinates={line} strokeColor={colors.route} strokeWidth={5} lineCap="round" lineJoin="round" />
        </>
      ) : null}
      {route?.stops.map((stop, i) => (
        <Pin key={`${stop.userId}-${stop.kind}`} point={at(stop)}>
          <Appear fromY={-6}>
            <StopPin n={i + 1} kind={stop.kind} />
          </Appear>
        </Pin>
      ))}
      {pickup && !route ? (
        <Pin point={at(pickup)} live>
          <Appear key={`${pickup.longitude},${pickup.latitude}`} fromY={-6}>
            <PickupDot />
          </Appear>
        </Pin>
      ) : null}
      {extra ? (
        <Pin point={at(extra)}>
          <Appear key={`${extra.longitude},${extra.latitude}`} fromY={-8}>
            <ExtraPin />
          </Appear>
        </Pin>
      ) : null}
      {riders?.map((r) => (
        <Pin key={r.id} point={at(r)}>
          <RiderPin initial={r.initial} />
        </Pin>
      ))}
      {destination && !route ? (
        <Pin point={at(destination)}>
          <Appear key={`${destination.longitude},${destination.latitude}`} fromY={-8}>
            <DropPin />
          </Appear>
        </Pin>
      ) : null}
    </MapView>
  );
}

const styles = StyleSheet.create({
  dotWrap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 3 },
  pin: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  pinCore: { width: 6, height: 6, borderRadius: 1 },
  rider: {
    width: 30,
    height: 30,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  riderText: { fontFamily: fonts.extrabold, fontSize: 15, lineHeight: 20 },
  stop: {
    width: 26,
    height: 26,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  stopText: { fontFamily: fonts.extrabold, fontSize: 13, lineHeight: 17 },
  extra: { width: 20, height: 20, borderRadius: 4, borderWidth: 3, borderStyle: 'dashed' },
});
