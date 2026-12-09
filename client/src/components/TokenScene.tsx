import { useEffect, useRef } from 'react';
import {
  AmbientLight, BoxGeometry, Color, CylinderGeometry, DirectionalLight, EdgesGeometry,
  Group, LineBasicMaterial, LineSegments, Mesh, MeshPhysicalMaterial, PerspectiveCamera,
  PointLight, RingGeometry, Scene, TorusGeometry, WebGLRenderer,
} from 'three';

export function TokenScene({ mode }: { mode: number }) {
  const host = useRef<HTMLDivElement>(null);
  const modeRef = useRef(mode);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    node.appendChild(renderer.domElement);
    node.dataset.rendered = 'true';

    const scene = new Scene();
    const camera = new PerspectiveCamera(35, 1, .1, 40);
    camera.position.set(4.2, 3.4, 7);
    camera.lookAt(0, .35, 0);

    scene.add(new AmbientLight(0xcbccff, 1.8));
    const key = new DirectionalLight(0xffffff, 3);
    key.position.set(3, 6, 4);
    const rim = new PointLight(0xfa975f, 32, 14);
    rim.position.set(-3, 1, 3);
    scene.add(key, rim);

    const stage = new Group();
    scene.add(stage);
    const metal = new MeshPhysicalMaterial({ color: 0x20194e, metalness: .48, roughness: .32 });
    const edge = new MeshPhysicalMaterial({ color: 0x8b73ff, emissive: 0x38237a, emissiveIntensity: .7, roughness: .25 });
    const tokenMaterial = new MeshPhysicalMaterial({ color: 0xbbacff, metalness: .3, roughness: .21, clearcoat: .9 });
    const orange = new MeshPhysicalMaterial({ color: 0xffaa76, emissive: 0xc05024, emissiveIntensity: .65 });
    const outline = new LineBasicMaterial({ color: 0xe3daff, transparent: true, opacity: .55 });

    const base = new Mesh(new CylinderGeometry(2.12, 2.24, .25, 72), metal);
    base.position.y = -.75;
    const platform = new Mesh(new CylinderGeometry(1.96, 2.08, .1, 72), edge);
    platform.position.y = -.58;
    stage.add(base, platform);

    for (const radius of [1.2, 1.55, 1.88]) {
      const ring = new Mesh(new RingGeometry(radius, radius + .018, 80), edge);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -.52;
      stage.add(ring);
    }

    const tokens = new Group();
    stage.add(tokens);
    const size = new BoxGeometry(1.54, .28, 1.54, 1, 1, 1);
    const wire = new EdgesGeometry(size);
    for (let i = 0; i < 3; i++) {
      const layer = new Mesh(size, i === 1 ? edge : tokenMaterial);
      layer.position.y = .02 + i * .55;
      layer.rotation.y = .13 * (i - 1);
      layer.add(new LineSegments(wire, outline));
      tokens.add(layer);
    }
    const center = new Mesh(new BoxGeometry(.55, .19, .55), orange);
    center.position.y = 1.39;
    center.rotation.y = Math.PI / 4;
    tokens.add(center);

    const orbit = new Mesh(new TorusGeometry(1.83, .023, 10, 96), orange);
    orbit.rotation.set(Math.PI * .38, 0, .24);
    orbit.position.y = .48;
    stage.add(orbit);

    const colors = [new Color('#bbacff'), new Color('#86f1dd'), new Color('#ffb88a')];
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const pointer = { x: 0, y: 0 };
    const target = { x: 0, y: 0 };
    let visible = true;
    let frame = 0;
    let time = 0;

    function draw(now: number) {
      frame = 0;
      if (!visible || document.hidden) return;
      if (!motion.matches) time = now / 1000;
      const active = modeRef.current;
      tokenMaterial.color.lerp(colors[active], motion.matches ? 1 : .075);
      stage.rotation.y = motion.matches ? -.12 : pointer.x * .38 + Math.sin(time * .48) * .12;
      stage.rotation.x = motion.matches ? 0 : pointer.y * .15;
      tokens.position.y = .14 + (motion.matches ? 0 : Math.sin(time * 1.7) * .12);
      orbit.rotation.z = .24 + (motion.matches ? 0 : time * .43);
      pointer.x += (target.x - pointer.x) * .1;
      pointer.y += (target.y - pointer.y) * .1;
      renderer.render(scene, camera);
      if (!motion.matches) frame = requestAnimationFrame(draw);
    }

    function render() {
      cancelAnimationFrame(frame);
      draw(performance.now());
    }
    const selectMode = () => render();
    node.addEventListener('scene-mode', selectMode);

    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      render();
    });
    resize.observe(node);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      render();
    });
    intersection.observe(node);
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const rect = node.getBoundingClientRect();
      target.x = ((event.clientX - rect.left) / rect.width - .5) * 2;
      target.y = ((event.clientY - rect.top) / rect.height - .5) * 2;
    };
    const leave = () => { target.x = 0; target.y = 0; };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerleave', leave);
    motion.addEventListener('change', render);
    document.addEventListener('visibilitychange', render);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerleave', leave);
      node.removeEventListener('scene-mode', selectMode);
      motion.removeEventListener('change', render);
      document.removeEventListener('visibilitychange', render);
      scene.traverse((object) => {
        if (object instanceof Mesh || object instanceof LineSegments) object.geometry.dispose();
      });
      for (const material of [metal, edge, tokenMaterial, orange, outline]) material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      delete node.dataset.rendered;
    };
  }, []);

  useEffect(() => { host.current?.dispatchEvent(new Event('scene-mode')); }, [mode]);
  return <div ref={host} className="token-renderer" aria-hidden="true" />;
}
