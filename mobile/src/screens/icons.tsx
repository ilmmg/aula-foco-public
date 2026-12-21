import React from 'react';
import { View } from 'react-native';

interface IconProps {
  color: string;
  size?: number;
}

/** Íconos geométricos puros (sin dependencias externas ni emojis dependientes de cada fabricante). */

export function QrIcon({ color, size = 20 }: IconProps) {
  const corner = Math.round(size * 0.36);
  const stroke = Math.max(2, Math.round(size * 0.1));
  return (
    <View style={{ width: size, height: size, position: 'relative' }} importantForAccessibility="no-hide-descendants">
      <View style={{ position: 'absolute', top: 0, left: 0, width: corner, height: corner, borderTopWidth: stroke, borderLeftWidth: stroke, borderColor: color, borderTopLeftRadius: 3 }} />
      <View style={{ position: 'absolute', top: 0, right: 0, width: corner, height: corner, borderTopWidth: stroke, borderRightWidth: stroke, borderColor: color, borderTopRightRadius: 3 }} />
      <View style={{ position: 'absolute', bottom: 0, left: 0, width: corner, height: corner, borderBottomWidth: stroke, borderLeftWidth: stroke, borderColor: color, borderBottomLeftRadius: 3 }} />
      <View style={{ position: 'absolute', bottom: 0, right: 0, width: corner, height: corner, borderBottomWidth: stroke, borderRightWidth: stroke, borderColor: color, borderBottomRightRadius: 3 }} />
      <View style={{ position: 'absolute', top: size * 0.44, left: size * 0.18, right: size * 0.18, height: stroke, borderRadius: 2, backgroundColor: color }} />
    </View>
  );
}

export function CheckIcon({ color, size = 18 }: IconProps) {
  const stroke = Math.max(2, Math.round(size * 0.13));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View
        style={{
          width: size * 0.62,
          height: size * 0.34,
          borderLeftWidth: stroke,
          borderBottomWidth: stroke,
          borderColor: color,
          transform: [{ rotate: '-45deg' }, { translateY: -size * 0.08 }],
        }}
      />
    </View>
  );
}

export function AlertIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
        <View style={{ width: 2.2, height: size * 0.32, borderRadius: 2, backgroundColor: color }} />
        <View style={{ width: 2.6, height: 2.6, borderRadius: 2, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function ClockIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View style={{ position: 'absolute', width: 2, height: size * 0.28, backgroundColor: color, borderRadius: 1, top: size * 0.2 }} />
      <View style={{ position: 'absolute', width: size * 0.24, height: 2, backgroundColor: color, borderRadius: 1, left: size * 0.44, top: size * 0.46 }} />
    </View>
  );
}

export function LockIcon({ color, size = 20 }: IconProps) {
  const bw = size * 0.72;
  const bh = size * 0.48;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: size * 0.06 }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.46, height: size * 0.36, borderTopLeftRadius: size * 0.24, borderTopRightRadius: size * 0.24, borderWidth: 2, borderBottomWidth: 0, borderColor: color, marginBottom: -1 }} />
      <View style={{ width: bw, height: bh, borderRadius: 4, borderWidth: 2, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 3, height: 4, borderRadius: 1.5, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function ShieldIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View
        style={{
          width: size * 0.76,
          height: size * 0.84,
          borderWidth: 2,
          borderColor: color,
          borderTopLeftRadius: 4,
          borderTopRightRadius: 4,
          borderBottomLeftRadius: size * 0.42,
          borderBottomRightRadius: size * 0.42,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: size * 0.3, height: size * 0.16, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: color, transform: [{ rotate: '-45deg' }, { translateY: -1 }] }} />
      </View>
    </View>
  );
}

export function PhoneIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View
        style={{
          width: size * 0.76,
          height: size * 0.76,
          borderLeftWidth: 3.5,
          borderBottomWidth: 3.5,
          borderColor: color,
          borderBottomLeftRadius: size * 0.42,
          borderTopLeftRadius: 3,
          borderBottomRightRadius: 3,
          transform: [{ rotate: '12deg' }],
        }}
      />
      <View style={{ position: 'absolute', top: size * 0.14, left: size * 0.24, width: 5, height: 5, borderRadius: 2.5, backgroundColor: color }} />
      <View style={{ position: 'absolute', bottom: size * 0.16, right: size * 0.18, width: 5, height: 5, borderRadius: 2.5, backgroundColor: color }} />
    </View>
  );
}

export function BellIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: 4, height: 3, borderRadius: 2, backgroundColor: color, marginBottom: -1 }} />
      <View style={{ width: size * 0.64, height: size * 0.56, borderTopLeftRadius: size * 0.32, borderTopRightRadius: size * 0.32, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, borderWidth: 2, borderColor: color }} />
      <View style={{ width: size * 0.82, height: 2, borderRadius: 1, backgroundColor: color, marginTop: -1 }} />
      <View style={{ width: 5, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: color, marginTop: 1 }} />
    </View>
  );
}

export function BatteryIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.78, height: size * 0.48, borderRadius: 3, borderWidth: 2, borderColor: color, padding: 2, justifyContent: 'center' }}>
        <View style={{ width: '70%', height: '100%', backgroundColor: color, borderRadius: 1 }} />
      </View>
      <View style={{ width: 2.5, height: size * 0.22, backgroundColor: color, borderTopRightRadius: 1.5, borderBottomRightRadius: 1.5, marginLeft: 1 }} />
    </View>
  );
}

export function EyeOffIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.86, height: size * 0.48, borderRadius: size * 0.3, borderWidth: 2, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: size * 0.22, height: size * 0.22, borderRadius: size * 0.11, backgroundColor: color }} />
      </View>
      <View style={{ position: 'absolute', width: size * 0.94, height: 2.2, borderRadius: 1.1, backgroundColor: color, transform: [{ rotate: '-35deg' }] }} />
    </View>
  );
}

export function AccessibilityPersonIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', gap: 1.5 }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.26, height: size * 0.26, borderRadius: size * 0.13, backgroundColor: color }} />
      <View style={{ width: size * 0.78, height: 2.4, borderRadius: 1.2, backgroundColor: color }} />
      <View style={{ flexDirection: 'row', gap: 3 }}>
        <View style={{ width: 2.4, height: size * 0.32, borderRadius: 1.2, backgroundColor: color, transform: [{ rotate: '12deg' }] }} />
        <View style={{ width: 2.4, height: size * 0.32, borderRadius: 1.2, backgroundColor: color, transform: [{ rotate: '-12deg' }] }} />
      </View>
    </View>
  );
}

export function RefreshIcon({ color, size = 18 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View
        style={{
          width: size * 0.76,
          height: size * 0.76,
          borderRadius: size * 0.38,
          borderWidth: 2,
          borderColor: color,
          borderRightColor: 'transparent',
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.14,
          right: size * 0.14,
          width: 0,
          height: 0,
          borderTopWidth: 4,
          borderTopColor: 'transparent',
          borderBottomWidth: 4,
          borderBottomColor: 'transparent',
          borderLeftWidth: 5,
          borderLeftColor: color,
          transform: [{ rotate: '35deg' }],
        }}
      />
    </View>
  );
}

export function ChevronLeftIcon({ color, size = 18 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View
        style={{
          width: size * 0.42,
          height: size * 0.42,
          borderLeftWidth: 2.4,
          borderBottomWidth: 2.4,
          borderColor: color,
          transform: [{ rotate: '45deg' }, { translateX: 1.5 }],
        }}
      />
    </View>
  );
}

export function GearIcon({ color, size = 20 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.76, height: size * 0.76, borderRadius: size * 0.38, borderWidth: 3.5, borderStyle: 'dashed', borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: size * 0.28, height: size * 0.28, borderRadius: size * 0.14, backgroundColor: color }} />
      </View>
    </View>
  );
}
