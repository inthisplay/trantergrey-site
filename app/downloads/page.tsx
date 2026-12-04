import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import styles from '@/components/ClientDownloads.module.css';
import { ClientDownloadsPage } from '@/components/ClientDownloadsPage';
export const metadata:Metadata={title:'Your files — TranterGrey',robots:{index:false,follow:false},referrer:'no-referrer'};
export default function DownloadsPage(){return <main className={styles.page}><SiteHeader/><ClientDownloadsPage/></main>;}
