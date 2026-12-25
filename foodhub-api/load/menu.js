import http from 'k6/http';
export const options = { vus: Number(__ENV.USERS || 30), duration: '30s' };
export default function () {
  http.get('http://localhost:3000/v1/restaurants/1/menu');
}