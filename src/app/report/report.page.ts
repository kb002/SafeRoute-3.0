import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule, NavController, ToastController, AlertController } from '@ionic/angular';
import { BottomNavComponent } from '../components/bottom-nav/bottom-nav.component';
import { Router } from '@angular/router';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, collection, query, where, onSnapshot } from 'firebase/firestore';
import * as L from 'leaflet';
import { Geolocation } from '@awesome-cordova-plugins/geolocation/ngx';

@Component({
  selector: 'app-report',
  templateUrl: './report.page.html',
  styleUrls: ['./report.page.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, IonicModule, BottomNavComponent],
})
export class ReportPage implements OnInit, OnDestroy {
  categories: string[] = ['Theft', 'Assault', 'Flood', 'Car Accident', 'Blocked Lane'];
  selectedCategory = 'all';
  selectedStatus = 'all';
  selectedSort = 'desc';
  reports: any[] = [];
  filteredReports: any[] = [];
  loading = true;

  private unsubscribeReports: (() => void) | null = null;
  private unsubscribeAuth: (() => void) | null = null;

  constructor(
    private navCtrl: NavController,
    private toastCtrl: ToastController,
    private alertCtrl: AlertController,
    private router: Router,
    private geolocation: Geolocation
  ) {}

  ngOnInit() {
    this.waitForUserAndListen();
  }

  waitForUserAndListen() {
    const auth = getAuth();
    this.unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (user) {
        this.listenToReports(user.uid);
      } else {
        this.reports = [];
        this.filteredReports = [];
        this.loading = false;
        this.showToast('Please log in to view your reports.');
      }
    });
  }

  listenToReports(userId: string) {
    this.loading = true;
    const firestore = getFirestore();
    const reportsRef = collection(firestore, 'reports');
    const q = query(reportsRef, where('userId', '==', userId));

    if (this.unsubscribeReports) this.unsubscribeReports();

    this.unsubscribeReports = onSnapshot(
      q,
      (snapshot) => {
        this.reports = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        this.applyFilters();
        this.loading = false;
      },
      (error) => {
        console.error('Error listening to reports:', error);
        this.showToast('Failed to fetch reports.');
        this.loading = false;
      }
    );
  }

  // Fixed: Combined filter now ignores case mismatches
  applyFilters() {
    let filtered = [...this.reports];

    if (this.selectedCategory !== 'all') {
      filtered = filtered.filter(
        (r) =>
          r.category &&
          r.category.toLowerCase() === this.selectedCategory.toLowerCase()
      );
    }

    if (this.selectedStatus !== 'all') {
      filtered = filtered.filter(
        (r) =>
          r.status &&
          r.status.toLowerCase() === this.selectedStatus.toLowerCase()
      );
    }

    filtered.sort((a, b) => {
      const da = new Date(a.datetime).getTime();
      const db = new Date(b.datetime).getTime();
      return this.selectedSort === 'asc' ? da - db : db - da;
    });

    this.filteredReports = filtered;
  }

  goBack() {
    this.navCtrl.back();
  }

  async addReport() {
    try {
      const position = await this.geolocation.getCurrentPosition();
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      const barangay = this.getBarangayForLocation(lat, lng);

      if (!barangay) {
        const alert = await this.alertCtrl.create({
          header: 'Outside Covered Barangays',
          message:
            'You are currently outside the covered barangays. You can still report an incident by selecting a covered location on the map.',
          cssClass: 'custom-alert',
          buttons: [
            {
              text: 'Go to Map',
              handler: () => this.navCtrl.navigateForward('/map'),
              cssClass: 'left-btn',
            },
            { text: 'OK', role: 'cancel', cssClass: 'right-btn' },
          ],
        });
        await alert.present();
        return;
      }

      this.navCtrl.navigateForward('/add-incident');
    } catch (error) {
      const alert = await this.alertCtrl.create({
        header: 'Location Error',
        message: 'Unable to detect your location. Please enable GPS and try again.',
        buttons: ['OK'],
      });
      await alert.present();
    }
  }

  getBarangayForLocation(lat: number, lng: number): string | null {
    return null;
  }

  async viewReport(reportId: string) {
    this.router.navigate(['/view-report', reportId]);
  }

  async showToast(message: string) {
    const toast = await this.toastCtrl.create({
      message,
      duration: 2000,
      color: 'warning',
      position: 'top',
    });
    await toast.present();
  }

  ngOnDestroy() {
    if (this.unsubscribeReports) this.unsubscribeReports();
    if (this.unsubscribeAuth) this.unsubscribeAuth();
  }
}
