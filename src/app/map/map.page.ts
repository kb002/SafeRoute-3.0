import { Component, AfterViewInit, OnDestroy } from '@angular/core';
import * as L from 'leaflet';
import { Geolocation } from '@awesome-cordova-plugins/geolocation/ngx';
import { CommonModule } from '@angular/common';
import { IonicModule, NavController } from '@ionic/angular';
import { BottomNavComponent } from '../components/bottom-nav/bottom-nav.component';

import {
  Firestore,
  collection,
  collectionData,
  where,
  query as fsQuery,
} from '@angular/fire/firestore';
import { Subscription } from 'rxjs';

// Default Leaflet icon
const iconRetinaUrl = 'assets/leaflet/marker-icon.png';
const iconUrl = 'assets/leaflet/marker-icon.png';
const shadowUrl = 'assets/leaflet/marker-shadow.png';

const defaultIcon = L.icon({
  iconRetinaUrl,
  iconUrl,
  shadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});
L.Marker.prototype.options.icon = defaultIcon;

/* ---------- Types ---------- */
type ReportStatus = 'pending' | 'verified' | 'resolved';
interface ReportDoc {
  id?: string;
  category?: string;
  description?: string;
  barangay?: string;
  datetime?: any;
  lat?: number | string;
  lng?: number | string;
  status?: ReportStatus;
  landmark?: string;
  userId?: string;
  createdBy?: string;
  color?: string;
}
type PointEx = {
  id?: string;
  lat: number; lng: number; color: string;
  category?: string; when?: Date;
  barangay?: string; landmark?: string; description?: string; status?: ReportStatus;
};
type ClusterEx = { center: { lat: number; lng: number }; points: PointEx[] };

@Component({
  selector: 'app-map',
  templateUrl: './map.page.html',
  styleUrls: ['./map.page.scss'],
  standalone: true,
  imports: [CommonModule, IonicModule, BottomNavComponent],
})
export class MapPage implements AfterViewInit, OnDestroy {
  map!: L.Map;
  currentMarker?: L.Marker;
  barangayPolygons: Record<string, L.Polygon> = {};

  categoriesCollapsed = true;

  // Layers for reports/clusters
  private outlineLayer = L.layerGroup();
  private clusterLayer = L.layerGroup();
  private reportHaloLayer = L.layerGroup();
  private reportDotLayer = L.layerGroup();
  private freshLayer = L.layerGroup();

  // Firestore subscription
  private reportsSub?: Subscription;
  private allReports: ReportDoc[] = [];

  // Multi-select filter
  selected = new Set<string>();
  private readonly SHOW_ALL_WHEN_NONE_SELECTED = true;

  // Colors for categories
  private catColor: Record<string, string> = {
    Theft: '#e11d48',
    Assault: '#2563eb',
    Flood: '#0ea5e9',
    'Car Accident': '#f97316',
    'Blocked Lane': '#22c55e',
    Others: '#6b7280',
  };

  private readonly HALO_RADIUS_M = 100;
  private readonly CLUSTER_RADIUS_M = 300;

  private POLYGONS: Record<string, [number, number][]> = {
    'Carig Sur': [
      [17.66301947673273, 121.73118056780248],
      [17.650777604730315, 121.7363049725038],
      [17.648095285699988, 121.74142937724469],
      [17.646994835565994, 121.7474198785615],
      [17.647613839593724, 121.75781303747257],
      [17.64630705081782, 121.76113307434694],
      [17.65634844734729, 121.76726792509308],
      [17.662056662792782, 121.7737636494125],
      [17.671068730302334, 121.75253549600292],
    ],
    'Carig Norte': [
      [17.671624175550466, 121.75279319559237],
      [17.672237528276824, 121.74996078301383],
      [17.67332111298083, 121.74805105029046],
      [17.671787736482027, 121.74712837043535],
      [17.681661811641, 121.73468332259671],
      [17.68650365860692, 121.741034546962],
      [17.685115906896026, 121.74414498449481],
      [17.685313, 121.757698],
      [17.683964, 121.765294],
      [17.685068, 121.772676],
      [17.684542, 121.779993],
      [17.664244, 121.770551],
    ],
    'Linao East': [
      [17.653743857017393, 121.73299772466706],
      [17.649092512763534, 121.71937432688945],
      [17.645146066156926, 121.72080126212546],
      [17.6462195899607, 121.7286011259559],
      [17.646833029272294, 121.7316266578886],
      [17.65229853844148, 121.73136629557996],
      [17.65253368248669, 121.73312582478904],
    ],
    'Linao West': [
      [17.648167710601882, 121.7070070603481],
      [17.66948759569577, 121.71155406737171],
      [17.653029482477105, 121.72105254734704],
      [17.64898010205808, 121.71935316957513],
      [17.648167710601882, 121.7070070603481],
    ],
    'Linao Norte': [
      [17.653767069733973, 121.73300244317701],
      [17.677981484640267, 121.72552487289595],
      [17.66942999982645, 121.7115730269331],
      [17.653057626072606, 121.7210653878961],
    ],
  };

  constructor(
    private geolocation: Geolocation,
    private navCtrl: NavController,
    private fs: Firestore
  ) {}

  async ngAfterViewInit() {
    await this.initializeMap();
  }

  ionViewWillEnter() {
    if (!this.map) {
      this.initializeMap();
    } else {
      this.map.invalidateSize();
    }
  }

  async initializeMap() {
    try {
      const position = await this.geolocation.getCurrentPosition();
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;

      if (this.map) this.map.remove();

      this.map = L.map('map', { center: [lat, lng], zoom: 14 });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
      }).addTo(this.map);

      const userMarker = L.marker([lat, lng]).addTo(this.map);
      userMarker.bindPopup('You are here').openPopup();

      this.outlineLayer.addTo(this.map);
      this.clusterLayer.addTo(this.map);
      this.reportHaloLayer.addTo(this.map);
      this.reportDotLayer.addTo(this.map);
      this.freshLayer.addTo(this.map);

      // Draw barangay polygons
      Object.entries(this.POLYGONS).forEach(([name, coords]) => {
        const polygon = L.polygon(coords as L.LatLngExpression[], {
          color: '#3CB371',
          weight: 2,
          dashArray: '8 6',
          fillColor: '#90EE90',
          fillOpacity: 0.25,
        }).addTo(this.map);
        this.barangayPolygons[name] = polygon;
      });

      // Click to add report
      this.map.on('click', (e: L.LeafletMouseEvent) => {
        const clickedLat = e.latlng.lat;
        const clickedLng = e.latlng.lng;
        const barangay = this.getBarangayForLocation(clickedLat, clickedLng);

        if (this.currentMarker) this.map.removeLayer(this.currentMarker);

        let popupContent = '';
        if (barangay) {
          popupContent = `
            <b>Add Report</b><br>
            <small>Barangay: ${barangay}</small><br>
            <button id="addReportBtn" style="
              margin-top:6px;
              background-color:#E1A96C;
              color:#1B3333;
              border:none;
              border-radius:8px;
              padding:5px 10px;
              font-weight:600;
              cursor:pointer;
            ">Add Report</button>
          `;
        } else {
          popupContent = `
            <b>Outside Barangay Area</b><br>
            <small>Reporting is only allowed within specified barangays.</small>
          `;
        }

        this.currentMarker = L.marker([clickedLat, clickedLng])
          .addTo(this.map)
          .bindPopup(popupContent)
          .openPopup();

        if (barangay) {
          setTimeout(() => {
            const btn = document.getElementById('addReportBtn');
            if (btn) {
              btn.addEventListener('click', () => {
                this.goToAddReport(clickedLat, clickedLng, barangay);
              });
            }
          }, 300);
        }
      });

      this.subscribeReports();
    } catch (error) {
      console.error('Error loading map:', error);
      alert('Could not get your location. Please enable GPS.');
    }
  }

  ngOnDestroy(): void {
    this.reportsSub?.unsubscribe();
    this.map?.off();
    [this.reportHaloLayer, this.reportDotLayer, this.clusterLayer, this.outlineLayer, this.freshLayer]
      .forEach(l => l.clearLayers());
    try { this.map?.remove(); } catch (e) {}
    // @ts-ignore
    this.map = undefined;
  }

  /* ---------- 🔍 Category filtering ---------- */
  toggleCategory(cat: string) {
    if (this.selected.has(cat)) {
      this.selected.delete(cat);
    } else {
      this.selected.add(cat);
    }
    this.renderReports();
  }

  isSelected(cat: string): boolean {
    return this.selected.has(cat);
  }

  /* ---------- Firestore subscription ---------- */
  private subscribeReports() {
    try {
      const q = fsQuery(collection(this.fs, 'reports'), where('status', '==', 'verified'));
      this.reportsSub = collectionData(q, { idField: 'id' }).subscribe({
        next: (rows: any) => { this.allReports = rows as ReportDoc[]; this.renderReports(); },
        error: (e) => console.error('reports subscribe error', e),
      });
    } catch (e) {
      console.error('subscribeReports error', e);
    }
  }

  /* ---------- Rendering ---------- */
  private renderReports() {
    this.reportDotLayer.clearLayers();
    this.reportHaloLayer.clearLayers();
    this.clusterLayer.clearLayers();

    const hasFilter = this.selected.size > 0;
    const base = this.allReports.slice();
    const active = hasFilter
      ? base.filter(r => r.category && this.selected.has(r.category!))
      : base;

    const points: PointEx[] = [];
    active.forEach((r) => {
      const c = this.coordsOf(r);
      if (!c) return;
      const color = r.color || this.catColor[r.category || 'Others'] || '#6b7280';
      const when = this.toDate(r.datetime);
      points.push({
        id: r.id, lat: c.lat, lng: c.lng, category: r.category, color, when,
        barangay: r.barangay, landmark: r.landmark, description: r.description, status: r.status
      });
    });

    let clusters: ClusterEx[] = [];
    if (points.length) clusters = this.clusterByProximity(points, this.CLUSTER_RADIUS_M, 2);

    this.drawClusters(clusters);

    points.forEach((p) => {
      const popupHtml = this.buildReportPopup(p);

      const dotIcon = L.divIcon({
        html: `<div style="background:${p.color};width:20px;height:20px;border-radius:50%;border:2px solid white"></div>`,
        iconSize: [20, 20],
        className: '',
      });
      L.marker([p.lat, p.lng], { icon: dotIcon })
        .bindPopup(popupHtml, { maxWidth: 280 })
        .addTo(this.reportDotLayer);

      L.circle([p.lat, p.lng], {
        radius: this.HALO_RADIUS_M,
        color: p.color,
        fillColor: p.color,
        fillOpacity: 0.15,
        weight: 2,
        bubblingMouseEvents: true,
        interactive: true,
      })
        .bindPopup(popupHtml, { maxWidth: 280 })
        .addTo(this.reportHaloLayer);
    });
  }

  /* ---------- Clustering, helpers, colors, etc. ---------- */
  private clusterByProximity(points: PointEx[], radiusM = 300, minPts = 2): ClusterEx[] {
    const n = points.length;
    if (n < minPts) return [];

    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const unite = (a: number, b: number) => {
      const pa = find(a), pb = find(b);
      if (pa !== pb) parent[pb] = pa;
    };

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const d = this.haversine(points[i].lat, points[i].lng, points[j].lat, points[j].lng);
        if (d <= radiusM) unite(i, j);
      }
    }

    const groups = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r)!.push(i);
    }

    const clusters: ClusterEx[] = [];
    groups.forEach(idxList => {
      if (idxList.length < minPts) return;
      const pts = idxList.map(i => points[i]);
      const center = this.centroidMean(pts);
      clusters.push({ center, points: pts });
    });

    return clusters;
  }

  private centroidMean(pts: { lat: number; lng: number }[]): { lat: number; lng: number } {
    const lat = pts.reduce((a, p) => a + p.lat, 0) / pts.length;
    const lng = pts.reduce((a, p) => a + p.lng, 0) / pts.length;
    return { lat, lng };
  }

  private drawClusters(clusters: ClusterEx[]) {
    this.clusterLayer.clearLayers();
    if (!clusters.length) return;

    const avgDist = (pts:{lat:number;lng:number}[], c:{lat:number;lng:number}) =>
      pts.reduce((s,p)=> s + this.haversine(p.lat, p.lng, c.lat, c.lng), 0) / (pts.length || 1);

    const counts = clusters.map(c => c.points.length);
    const avgD   = clusters.map(c => avgDist(c.points, c.center));

    const cMin = Math.min(...counts), cMax = Math.max(...counts);
    const dMin = Math.min(...avgD),   dMax = Math.max(...avgD);

    const normCount = (v:number) => (cMax===cMin ? 1 : (v - cMin) / (cMax - cMin));
    const normCompact = (v:number) => (dMax===dMin ? 1 : 1 - (v - dMin) / (dMax - dMin));

    clusters.forEach((c, i) => {
      const score = 0.65 * normCount(counts[i]) + 0.35 * normCompact(avgD[i]);
      const color = this.dangerColor(score);

      L.circle([c.center.lat, c.center.lng], {
        color, fillColor: color, fillOpacity: 0.45,
        radius: this.CLUSTER_RADIUS_M, bubblingMouseEvents: true, interactive: true,
      })
        .bindPopup(
          `<b>Risk Level:</b> ${score<.33?'Low':score<.66?'Medium':'High'}<br>
           <b>Total Incidents:</b> ${counts[i]}<br>
           <b>Avg. Spread:</b> ${avgD[i].toFixed(0)} m<br>
           <b>Proximity Radius:</b> ${this.CLUSTER_RADIUS_M} m`,
          { maxWidth: 320 }
        )
        .addTo(this.clusterLayer);
    });
  }

  private buildReportPopup(p: PointEx): string {
    const dt = p.when ? this.formatDateTime(p.when) : '—';
    const cat = p.category || '—';
    const brgy = p.barangay || '—';
    const lm = p.landmark || '—';
    const desc = (p.description && p.description.trim().length ? p.description : '—');
    const st = (p.status || 'verified').toUpperCase();
    const lat = p.lat.toFixed(6);
    const lng = p.lng.toFixed(6);

    return `
      <div style="font: 14px/1.3 system-ui;">
        <div style="font-weight:700;margin-bottom:6px;">Incident Report</div>
        <div><b>Category:</b> ${cat}</div>
        <div><b>Barangay:</b> ${brgy}</div>
        <div><b>Landmark:</b> ${lm}</div>
        <div><b>Description:</b> ${this.escapeHtml(desc)}</div>
        <div><b>Date / Time:</b> ${dt}</div>
        <div><b>Coords:</b> ${lat}, ${lng}</div>
        <div><b>Status:</b> ${st}</div>
      </div>
    `;
  }

  private formatDateTime(d: Date): string {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).format(d);
  }

  private escapeHtml(s: string): string {
    return (s || '').replace(/[&<>"']/g, c => (
      { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' } as any
    )[c]);
  }

  private coordsOf(r: ReportDoc): { lat: number; lng: number } | null {
    const toNum = (v:any)=> (typeof v==='number'?v: typeof v==='string'?parseFloat(v):NaN);
    const lat = toNum(r.lat); const lng = toNum(r.lng);
    return !isNaN(lat)&&!isNaN(lng) ? {lat,lng} : null;
  }

  private toDate(v:any): Date | undefined {
    if (!v) return undefined;
    if (v instanceof Date) return v;
    if (typeof (v as any)?.toDate === 'function') return (v as any).toDate();
    if (typeof v?.seconds === 'number') return new Date(v.seconds * 1000);
    const d = new Date(v); return isNaN(+d) ? undefined : d;
  }

  private haversine(lat1:number, lon1:number, lat2:number, lon2:number): number {
    const R = 6371000;
    const toRad = (d:number)=> d * Math.PI / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat/2)**2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon/2)**2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private dangerColor(score01: number): string {
    if (score01 < 0.33) return '#ffff00';
    if (score01 < 0.66) return '#ffa500';
    return '#ff0000';
  }

  getBarangayForLocation(lat: number, lng: number): string | null {
    const point = L.latLng(lat, lng);
    for (const [name, polygon] of Object.entries(this.barangayPolygons)) {
      if (polygon.getBounds().contains(point) && this.pointInPolygon(point, polygon)) {
        return name;
      }
    }
    return null;
  }

  pointInPolygon(point: L.LatLng, polygon: L.Polygon): boolean {
    const polyPoints = polygon.getLatLngs()[0] as L.LatLng[];
    let inside = false;
    for (let i = 0, j = polyPoints.length - 1; i < polyPoints.length; j = i++) {
      const xi = polyPoints[i].lat, yi = polyPoints[i].lng;
      const xj = polyPoints[j].lat, yj = polyPoints[j].lng;
      const intersect =
        yi > point.lng !== yj > point.lng &&
        point.lat < ((xj - xi) * (point.lng - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  goToAddReport(lat: number, lng: number, barangay: string) {
    this.navCtrl.navigateForward(['/add-incident'], {
      queryParams: { lat, lng, barangay },
    });
  }

  toggleCategories() {
    this.categoriesCollapsed = !this.categoriesCollapsed;
  }

  goBack() {
    this.navCtrl.back();
  }
}
