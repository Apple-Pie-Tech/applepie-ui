import { Link, useRouter, type Href } from 'expo-router';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Fonts, Spacing } from '@/constants/theme';
import {
  PRIVACY_CONTACT_EMAIL,
  PRIVACY_SECTIONS,
  PRIVACY_TITLE,
  PRIVACY_UPDATED,
  privacyContactHref,
} from '@/features/privacy/privacy-copy';

const SPACE = '#03050c';
const PANEL = 'rgba(8, 12, 23, 0.94)';
const TEXT = '#fff4e3';
const MUTED = 'rgba(255, 244, 227, 0.62)';
const BORDER = 'rgba(255, 244, 227, 0.12)';
const APPLE_ORANGE = '#ff965c';

/** Public: no sign-in, no app chrome. Play links here as the app's policy URL. */
export function PrivacyScreen() {
  const router = useRouter();

  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/' as Href);
  };

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.panel}>
          <Pressable accessibilityRole="button" onPress={goBack} style={styles.back}>
            <Text style={styles.backText}>Back</Text>
          </Pressable>

          <Text accessibilityRole="header" style={styles.title}>
            {PRIVACY_TITLE}
          </Text>
          <Text style={styles.updated}>{PRIVACY_UPDATED}</Text>

          {PRIVACY_SECTIONS.map((section) => (
            <View key={section.id} style={styles.section}>
              <Text style={styles.sectionTitle}>{section.title}</Text>
              {section.paragraphs.map((paragraph) => (
                <Text key={paragraph} style={styles.paragraph}>
                  {paragraph}
                </Text>
              ))}
            </View>
          ))}

          <Link href={privacyContactHref() as Href} style={styles.contact}>
            {PRIVACY_CONTACT_EMAIL}
          </Link>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  back: {
    alignSelf: 'flex-start',
    marginBottom: Spacing.three,
    paddingVertical: Spacing.one,
  },
  backText: {
    color: APPLE_ORANGE,
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '700',
  },
  contact: {
    color: APPLE_ORANGE,
    fontFamily: Fonts.sans,
    fontSize: 16,
    fontWeight: '700',
    marginTop: Spacing.four,
  },
  content: {
    alignItems: 'center',
    flexGrow: 1,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.five,
  },
  panel: {
    backgroundColor: PANEL,
    borderColor: BORDER,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 680,
    padding: Spacing.four,
    width: '100%',
  },
  paragraph: {
    color: MUTED,
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 23,
  },
  screen: {
    backgroundColor: SPACE,
    flex: 1,
  },
  section: {
    gap: Spacing.two,
    marginTop: Spacing.four,
  },
  sectionTitle: {
    color: TEXT,
    fontFamily: Fonts.sans,
    fontSize: 19,
    fontWeight: '700',
  },
  title: {
    color: TEXT,
    fontFamily: Fonts.sans,
    fontSize: 34,
    fontWeight: '700',
    lineHeight: 40,
  },
  updated: {
    color: MUTED,
    fontFamily: Fonts.mono,
    fontSize: 12,
    marginTop: Spacing.two,
  },
});
