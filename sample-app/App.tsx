import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  getAnalytics,
  getAppInstanceId,
  logEvent,
  setAnalyticsCollectionEnabled,
  setUserId,
  setUserProperty,
} from '@react-native-firebase/analytics';

const analytics = getAnalytics();

function App() {
  const [statusText, setStatusText] = useState('Ready');
  const [instanceId, setInstanceId] = useState<string>('loading...');
  const [eventCount, setEventCount] = useState(0);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await setAnalyticsCollectionEnabled(analytics, true);
        const id = await getAppInstanceId(analytics);
        if (mounted) {
          setInstanceId(id ?? 'unavailable');
        }
        logEvent(analytics, 'screen_view', {
          screen_name: 'HomeScreen',
          screen_class: 'MainActivity',
        });
      } catch (err) {
        if (mounted) {
          setStatusText(`Init error: ${String(err)}`);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const recordAction = (label: string, fn: () => Promise<void> | void) => {
    Promise.resolve(fn())
      .then(() => {
        setEventCount(prev => prev + 1);
        setStatusText(`Sent: ${label} @ ${new Date().toLocaleTimeString()}`);
      })
      .catch(err => {
        setStatusText(`Error (${label}): ${String(err)}`);
      });
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.container}>
          <Text style={styles.heading}>Firebase Analytics Sample</Text>
          <Text style={styles.subtext}>Package: com.nexus.app</Text>
          <Text style={styles.meta}>App Instance ID: {instanceId}</Text>
          <Text style={styles.meta}>Dispatched actions: {eventCount}</Text>
          <View style={styles.statusBox}>
            <Text style={styles.statusText}>{statusText}</Text>
          </View>

          <Pressable
            testID="btn-select-content"
            style={styles.button}
            onPress={() =>
              recordAction('select_content', () =>
                logEvent(analytics, 'select_content', {
                  content_type: 'article',
                  item_id: 'article_001',
                }),
              )
            }>
            <Text style={styles.buttonText}>1. Log select_content</Text>
          </Pressable>

          <Pressable
            testID="btn-add-to-cart"
            style={styles.button}
            onPress={() =>
              recordAction('add_to_cart', () =>
                logEvent(analytics, 'add_to_cart', {
                  currency: 'USD',
                  value: 29.99,
                  items: [
                    {
                      item_id: 'sku_demo_42',
                      item_name: 'Interceptor Test Pack',
                      price: 29.99,
                      quantity: 1,
                    },
                  ],
                }),
              )
            }>
            <Text style={styles.buttonText}>2. Log add_to_cart</Text>
          </Pressable>

          <Pressable
            testID="btn-purchase"
            style={styles.button}
            onPress={() =>
              recordAction('purchase', () =>
                logEvent(analytics, 'purchase', {
                  transaction_id: `txn_${Date.now()}`,
                  currency: 'USD',
                  value: 29.99,
                }),
              )
            }>
            <Text style={styles.buttonText}>3. Log purchase</Text>
          </Pressable>

          <Pressable
            testID="btn-custom-event"
            style={styles.button}
            onPress={() =>
              recordAction('demo_button_tap', () =>
                logEvent(analytics, 'demo_button_tap', {
                  source_screen: 'home',
                  button_name: 'custom_probe',
                  tap_seq: eventCount + 1,
                }),
              )
            }>
            <Text style={styles.buttonText}>4. Log custom event (demo_button_tap)</Text>
          </Pressable>

          <Pressable
            testID="btn-user-profile"
            style={styles.buttonSecondary}
            onPress={() =>
              recordAction('set_user_id_and_property', async () => {
                await setUserId(analytics, 'demo_user_42');
                await setUserProperty(analytics, 'plan_tier', 'pro_tester');
                logEvent(analytics, 'profile_updated', {
                  tier: 'pro_tester',
                });
              })
            }>
            <Text style={styles.buttonText}>5. Set User ID + Property</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  container: {
    padding: 20,
    gap: 12,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0f172a',
  },
  subtext: {
    fontSize: 13,
    color: '#475569',
  },
  meta: {
    fontSize: 12,
    color: '#334155',
    fontFamily: 'monospace',
  },
  statusBox: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#e2e8f0',
    marginVertical: 6,
  },
  statusText: {
    fontSize: 13,
    color: '#0f172a',
  },
  button: {
    backgroundColor: '#2563eb',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  buttonSecondary: {
    backgroundColor: '#0f766e',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
});

export default App;
