import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, ScrollView, View, useWindowDimensions } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { useRoute } from '@react-navigation/native'
import { Image } from 'expo-image'
import { StatusBar } from 'expo-status-bar'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useContentWidth } from '../../hooks/useContentWidth'
import { useFileImageSource } from '../../hooks/useFileImageSource'
import { move, project } from '../../lib/motion'
import { T } from '../shell/primitives'
import { ZoomDismissal } from './ZoomDismissal'

export type Photo = { id: string; url: string; name: string }

const WHITE = '#ffffff'

/** Photos on a black page: swipe to the next one, pinch or double-tap to look closer, drag down to close. */
export function PhotoPager({ photos, start, onPhoto }: { photos: Photo[]; start: string; onPhoto?: (id: string) => void }) {
  const router = useRouter()
  const width = useContentWidth()
  const { height } = useWindowDimensions()
  const [zoomed, setZoomed] = useState(false)
  const [current, setCurrent] = useState(start)
  const first = Math.max(0, photos.findIndex((photo) => photo.id === start))
  // A page that grew out of its thumbnail goes back into it when dragged, and iOS does that. Others close here.
  const grown = Object.keys((useRoute().params as object | undefined) ?? {}).some((key) => key.includes('zoom_transition'))
  const drag = useSharedValue(0)
  const close = Gesture.Pan()
    .enabled(!grown && !zoomed)
    .maxPointers(1)
    .activeOffsetY([-9999, 14])
    .failOffsetX([-14, 14])
    .onUpdate((event) => drag.set(Math.max(0, event.translationY)))
    .onEnd((event) => {
      if (event.translationY + project(event.velocityY) * 0.4 > 160) {
        drag.set(move(height, 'shrink', event.velocityY))
        scheduleOnRN(router.back)
      } else drag.set(move(0, 'settle', event.velocityY))
    })
  const dragged = useAnimatedStyle(() => ({ transform: [{ translateY: drag.get() }, { scale: interpolate(drag.get(), [0, height], [1, 0.6], 'clamp') }] }))
  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      <StatusBar style="light" />
      <ZoomDismissal blocked={zoomed} />
      <Stack.Screen
        options={{
          title: photos.find((photo) => photo.id === current)?.name ?? '', headerTintColor: WHITE, headerTitleStyle: { fontFamily: 'GeistSemibold', color: WHITE },
          contentStyle: { backgroundColor: '#000000' }, fullScreenGestureEnabled: false,
        }}
      />
      <GestureDetector gesture={close}>
        <Animated.View style={[{ flex: 1 }, dragged]}>
          <FlatList
            horizontal pagingEnabled scrollEnabled={!zoomed && photos.length > 1} showsHorizontalScrollIndicator={false} contentInsetAdjustmentBehavior="never"
            data={photos}
            keyExtractor={(photo) => photo.id}
            initialScrollIndex={first}
            getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
            initialNumToRender={1} maxToRenderPerBatch={2} windowSize={3}
            extraData={current}
            onMomentumScrollEnd={({ nativeEvent }) => {
              const photo = photos[Math.round(nativeEvent.contentOffset.x / width)]
              if (!photo || photo.id === current) return
              setCurrent(photo.id)
              onPhoto?.(photo.id)
            }}
            renderItem={({ item }) => <PhotoPage photo={item} width={width} height={height} shown={item.id === current} onZoomed={setZoomed} />}
          />
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

function PhotoPage({ photo, width, height, shown, onZoomed }: { photo: Photo; width: number; height: number; shown: boolean; onZoomed: (zoomed: boolean) => void }) {
  const source = useFileImageSource(photo.url)
  const scroll = useRef<ScrollView>(null)
  const zoomed = useRef(false)
  const lastTap = useRef(0)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  // Photos left behind go back to their full view.
  useEffect(() => {
    if (!shown && zoomed.current) scroll.current?.getScrollResponder().scrollResponderZoomTo({ x: 0, y: 0, width, height, animated: false })
  }, [shown, width, height])
  if (state === 'failed' || !source) {
    return (
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 40 }}>
        <T accessibilityRole="alert" style={{ color: '#a1a1aa', fontSize: 16, lineHeight: 22, textAlign: 'center' }}>Could not load this photo.</T>
        <Pressable accessibilityRole="button" onPress={() => setState('loading')} style={({ pressed }) => ({ height: 40, borderRadius: 20, paddingHorizontal: 18, justifyContent: 'center', backgroundColor: pressed ? '#45454c' : '#2c2c30' })}>
          <T style={{ color: WHITE, fontSize: 15 }}>Try again</T>
        </Pressable>
      </View>
    )
  }
  return (
    <ScrollView
      ref={scroll} style={{ width, height }} contentContainerStyle={{ width, height }} contentInsetAdjustmentBehavior="never"
      maximumZoomScale={5} minimumZoomScale={1} centerContent bouncesZoom alwaysBounceVertical={false} alwaysBounceHorizontal={false}
      showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false} scrollEventThrottle={32}
      onScroll={({ nativeEvent }) => {
        const now = nativeEvent.zoomScale > 1.05
        if (now === zoomed.current) return
        zoomed.current = now
        onZoomed(now)
      }}
    >
      <Pressable
        accessibilityRole="image" accessibilityLabel={photo.name} accessibilityHint="Pinch or double-tap to zoom" style={{ width, height }}
        onPress={({ nativeEvent: { locationX, locationY } }) => {
          const now = Date.now()
          const double = now - lastTap.current < 280
          lastTap.current = double ? 0 : now
          if (!double) return
          const size = zoomed.current ? { width, height } : { width: width / 2.5, height: height / 2.5 }
          scroll.current?.getScrollResponder().scrollResponderZoomTo({
            x: zoomed.current ? 0 : locationX - size.width / 2, y: zoomed.current ? 0 : locationY - size.height / 2, ...size, animated: true,
          })
        }}
      >
        <Image alt={photo.name} source={source} style={{ width, height }} contentFit="contain" onLoad={() => setState('ready')} onError={() => setState('failed')} />
      </Pressable>
      {state === 'loading' ? <ActivityIndicator color="#a1a1aa" style={{ position: 'absolute', top: height / 2 - 10, alignSelf: 'center' }} /> : null}
    </ScrollView>
  )
}
