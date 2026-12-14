import { Jimp, loadFont } from 'jimp';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  SANS_16_WHITE,
  SANS_16_BLACK,
  SANS_32_WHITE,
  SANS_32_BLACK,
  SANS_64_WHITE,
  SANS_64_BLACK,
  SANS_128_WHITE,
  SANS_128_BLACK,
} = require('jimp/fonts') as Record<string, string>;

export interface WatermarkData {
  timestamp: string;
  capturedAt?: Date;
  timeZone?: string;
  coordinates?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  customerName: string;
  address?: string | null;
  district?: string | null;
  advisor?: string | null;
  verificationCode?: string | null;
}

export interface WatermarkResult {
  base64: string;
  mimeType: string;
  verified: boolean;
}

const SHORT_MONTHS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

const SHORT_DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function formatTimemarkDateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour').padStart(2, '0');
  const minute = get('minute').padStart(2, '0');
  const day = get('day').padStart(2, '0');
  const monthIdx = Math.max(0, Math.min(11, Number(get('month')) - 1));
  const year = get('year');

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const weekdayStr = SHORT_DAYS[weekdayMap[get('weekday')] ?? date.getDay()] ?? '';

  return {
    timeText: `${hour}:${minute}`,
    dateText: `${day} de ${SHORT_MONTHS[monthIdx]} ${year}`,
    weekdayText: weekdayStr,
  };
}

function formatDegreeCoords(
  lat?: number | null,
  lng?: number | null,
  fallback?: string | null,
): string {
  if (typeof lat === 'number' && typeof lng === 'number') {
    const ns = lat < 0 ? 'S' : 'N';
    const ew = lng < 0 ? 'W' : 'E';
    return `Coordenadas: ${Math.abs(lat).toFixed(6)}°${ns}, ${Math.abs(lng).toFixed(6)}°${ew}`;
  }
  if (fallback) {
    return `Coordenadas: ${fallback}`;
  }
  return 'Coordenadas: Sin GPS';
}

export class WatermarkService {
  private font16W = loadFont(SANS_16_WHITE);
  private font16B = loadFont(SANS_16_BLACK);
  private font32W = loadFont(SANS_32_WHITE);
  private font32B = loadFont(SANS_32_BLACK);
  private font64W = loadFont(SANS_64_WHITE);
  private font64B = loadFont(SANS_64_BLACK);
  private font128W = loadFont(SANS_128_WHITE);
  private font128B = loadFont(SANS_128_BLACK);

  private printWithShadow(
    img: Awaited<ReturnType<typeof Jimp.read>>,
    fontWhite: Awaited<ReturnType<typeof loadFont>>,
    fontBlack: Awaited<ReturnType<typeof loadFont>>,
    x: number,
    y: number,
    text: string,
    shadowOffset = 2,
  ) {
    img.print({ font: fontBlack, x: x + shadowOffset, y: y + shadowOffset, text });
    img.print({ font: fontWhite, x, y, text });
  }

  async applyWatermark(
    base64Data: string,
    mimeType: string,
    data: WatermarkData,
  ): Promise<WatermarkResult> {
    try {
      const buffer = Buffer.from(base64Data, 'base64');
      const img = await Jimp.read(buffer);

      const width = img.bitmap.width;
      const height = img.bitmap.height;

      const isLarge = width >= 900;
      const isMedium = width >= 540 && width < 900;

      const [
        timeFontW,
        timeFontB,
        metaFontW,
        metaFontB,
        smallFontW,
        smallFontB,
      ] = await Promise.all(
        isLarge
          ? [
              this.font128W,
              this.font128B,
              this.font32W,
              this.font32B,
              this.font16W,
              this.font16B,
            ]
          : isMedium
            ? [
                this.font64W,
                this.font64B,
                this.font32W,
                this.font32B,
                this.font16W,
                this.font16B,
              ]
            : [
                this.font64W,
                this.font64B,
                this.font16W,
                this.font16B,
                this.font16W,
                this.font16B,
              ],
      );

      // Soft translucent bottom gradient (no heavy solid bar) for legibility
      const gradientHeight = Math.round(height * 0.28);
      const bands = 14;
      const bandHeight = Math.max(1, Math.ceil(gradientHeight / bands));
      for (let i = 0; i < bands; i++) {
        const progress = (i + 1) / bands;
        const alpha = Math.round(progress * progress * 0x88);
        const band = new Jimp({
          width,
          height: bandHeight,
          color: alpha, // 0x00000000 + alpha
        });
        img.composite(band, 0, height - gradientHeight + i * bandHeight);
      }

      const tz = data.timeZone || 'America/Lima';
      const capturedDate = data.capturedAt ?? new Date();
      const { timeText, dateText, weekdayText } = formatTimemarkDateParts(
        capturedDate,
        tz,
      );

      const pad = isLarge ? 28 : 16;
      const shadow = isLarge ? 3 : 2;
      const timeHeight = isLarge ? 104 : 56;
      const timeWidth = isLarge ? 310 : 155;
      const metaLineHeight = isLarge ? 36 : isMedium ? 34 : 20;

      const locationText = [
        data.address?.trim() || data.customerName,
        data.district?.trim(),
      ]
        .filter(Boolean)
        .join(', ');
      const coordsText = formatDegreeCoords(
        data.latitude,
        data.longitude,
        data.coordinates,
      );

      // Bottom-left Timemark block positioning
      const coordsY = height - pad - metaLineHeight;
      const locationY = coordsY - metaLineHeight - (isLarge ? 6 : 4);
      const timeBlockY = locationY - timeHeight - (isLarge ? 12 : 8);

      // 1. Big time on left
      this.printWithShadow(
        img,
        timeFontW,
        timeFontB,
        pad,
        timeBlockY,
        timeText,
        shadow,
      );

      // 2. Vertical accent bar next to time
      const barX = pad + timeWidth;
      const barWidth = isLarge ? 4 : 3;
      const barHeight = isLarge ? 86 : 46;
      const barY = timeBlockY + (isLarge ? 14 : 6);
      const divider = new Jimp({
        width: barWidth,
        height: barHeight,
        color: 0xffffffff,
      });
      img.composite(divider, barX, barY);

      // 3. Date & weekday stacked right of divider
      const dateX = barX + (isLarge ? 16 : 10);
      this.printWithShadow(
        img,
        metaFontW,
        metaFontB,
        dateX,
        barY - (isLarge ? 2 : 0),
        dateText,
        shadow,
      );
      this.printWithShadow(
        img,
        metaFontW,
        metaFontB,
        dateX,
        barY + metaLineHeight + (isLarge ? 4 : 2),
        weekdayText,
        shadow,
      );

      // 4. Address / District & Coordinates
      this.printWithShadow(
        img,
        metaFontW,
        metaFontB,
        pad,
        locationY,
        locationText.slice(0, 58),
        shadow,
      );
      this.printWithShadow(
        img,
        metaFontW,
        metaFontB,
        pad,
        coordsY,
        coordsText,
        shadow,
      );

      // 5. Top-right Wayra badge ("Wayra" + "Foto 100% Real")
      const brandLabel = 'Wayra';
      const realLabel = 'Foto 100% Real';
      const topRightX = width - pad - (isLarge ? 210 : 120);
      this.printWithShadow(
        img,
        metaFontW,
        metaFontB,
        topRightX,
        pad,
        brandLabel,
        shadow,
      );
      this.printWithShadow(
        img,
        smallFontW,
        smallFontB,
        topRightX,
        pad + metaLineHeight,
        realLabel,
        1,
      );

      // 6. Bottom-right subtle verification stamp
      if (data.verificationCode) {
        const badgeText = `${data.verificationCode} · Wayra Verified`;
        const badgeX = Math.max(pad, width - pad - badgeText.length * (isLarge ? 9 : 8));
        this.printWithShadow(
          img,
          smallFontW,
          smallFontB,
          badgeX,
          height - pad - 18,
          badgeText,
          1,
        );
      }

      const outputMime = mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
      const watermarkedBuffer = await img.getBuffer(outputMime);

      return {
        base64: watermarkedBuffer.toString('base64'),
        mimeType: outputMime,
        verified: Boolean(
          (typeof data.latitude === 'number' && typeof data.longitude === 'number') ||
            data.coordinates,
        ),
      };
    } catch {
      return {
        base64: base64Data,
        mimeType,
        verified: false,
      };
    }
  }
}

export const watermarkService = new WatermarkService();
