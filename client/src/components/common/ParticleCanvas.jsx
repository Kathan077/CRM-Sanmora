'use client';

import React, { useEffect, useRef, useState } from 'react';

export default function ParticleCanvas() {
  const [mounted, setMounted] = useState(false);
  const canvasRef = useRef(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const canvas = canvasRef.current;
    if (!canvas) return;


    // Skip heavy canvas animation if user prefers reduced motion
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let animationFrameId;
    const isLowEndDevice = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) || window.innerWidth < 768;
    const dpr = isLowEndDevice ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    let width = window.innerWidth;
    let height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Mouse tracker
    const mouse = {
      x: -1000,
      y: -1000,
      radius: 160,
      active: false
    };

    // Shockwaves on click
    const shockwaves = [];

    const colors = [
      'rgba(124, 58, 237, ', // Electric Royal Purple
      'rgba(37, 99, 235, ',  // Vivid Indigo Blue
      'rgba(6, 182, 212, ',  // Electric Cyan
      'rgba(244, 63, 94, ',  // Neon Coral Pink
      'rgba(16, 185, 129, '  // Cyber Emerald
    ];

    // Lightweight responsive particle density tuned for smooth performance even on low-end devices
    const getParticleCount = () => {
      if (window.innerWidth < 640) return 18;
      if (isLowEndDevice || window.innerWidth < 1024) return 26;
      return 42;
    };

    class Particle {
      constructor() {
        this.reset();
      }

      reset() {
        this.x = Math.random() * width;
        this.y = Math.random() * height;
        this.vx = (Math.random() - 0.5) * 0.6;
        this.vy = (Math.random() - 0.5) * 0.6;
        this.baseRadius = Math.random() * 2 + 1.2;
        this.radius = this.baseRadius;
        this.colorBase = colors[Math.floor(Math.random() * colors.length)];
        this.alpha = Math.random() * 0.45 + 0.35;
        this.fillStyleCached = `${this.colorBase}${this.alpha.toFixed(2)})`;
        this.glowStyleCached = `${this.colorBase}${(this.alpha * 0.25).toFixed(2)})`;
        this.pulseSpeed = Math.random() * 0.02 + 0.008;
        this.pulseAngle = Math.random() * Math.PI * 2;
      }

      update() {
        this.x += this.vx;
        this.y += this.vy;

        if (this.x < 0 || this.x > width) this.vx *= -1;
        if (this.y < 0 || this.y > height) this.vy *= -1;

        this.pulseAngle += this.pulseSpeed;
        this.radius = this.baseRadius + Math.sin(this.pulseAngle) * 0.6;

        if (mouse.active) {
          const dx = mouse.x - this.x;
          const dy = mouse.y - this.y;
          const distSq = dx * dx + dy * dy;
          const maxR = mouse.radius;

          if (distSq < maxR * maxR && distSq > 1) {
            const dist = Math.sqrt(distSq);
            const force = (maxR - dist) / maxR;
            this.x += (dx / dist) * force * 1.1;
            this.y += (dy / dist) * force * 1.1;
            this.radius = this.baseRadius + force * 2;
          }
        }
      }

      draw() {
        const r = Math.max(0.6, this.radius);
        // Outer soft halo (avoids expensive per-particle createRadialGradient every frame)
        ctx.beginPath();
        ctx.arc(this.x, this.y, r * 2.1, 0, Math.PI * 2);
        ctx.fillStyle = this.glowStyleCached;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
        ctx.fillStyle = this.fillStyleCached;
        ctx.fill();
      }
    }

    let particles = Array.from({ length: getParticleCount() }, () => new Particle());

    // Resize handler
    const handleResize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      particles = Array.from({ length: getParticleCount() }, () => new Particle());
    };

    // Mouse Event Handlers
    const handleMouseMove = (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    };

    const handleMouseLeave = () => {
      mouse.active = false;
    };

    const handleClick = (e) => {
      if (shockwaves.length > 5) shockwaves.shift();
      shockwaves.push({
        x: e.clientX,
        y: e.clientY,
        radius: 5,
        maxRadius: 120,
        alpha: 0.7,
        color: colors[Math.floor(Math.random() * colors.length)]
      });
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseleave', handleMouseLeave);
    window.addEventListener('click', handleClick, { passive: true });

    // Throttled ~30fps render loop (smooth visuals with 50%+ lower CPU/GPU usage)
    const maxConnectDist = 115;
    const maxConnectDistSq = maxConnectDist * maxConnectDist;
    const mouseRadiusSq = mouse.radius * mouse.radius;
    let lastFrameTime = 0;

    const render = (now = 0) => {
      animationFrameId = requestAnimationFrame(render);
      if (document.hidden || (now - lastFrameTime) < 32) return;
      lastFrameTime = now;

      ctx.clearRect(0, 0, width, height);

      // Draw particle connections using squared distance check (skip sqrt when out of range)
      ctx.lineWidth = 0.8;
      for (let i = 0; i < particles.length; i++) {
        const pi = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const pj = particles[j];
          const dx = pi.x - pj.x;
          const dy = pi.y - pj.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < maxConnectDistSq) {
            const lineAlpha = (1 - Math.sqrt(distSq) / maxConnectDist) * 0.22;
            ctx.beginPath();
            ctx.moveTo(pi.x, pi.y);
            ctx.lineTo(pj.x, pj.y);
            ctx.strokeStyle = `rgba(124, 58, 237, ${lineAlpha.toFixed(2)})`;
            ctx.stroke();
          }
        }
      }

      // Connect to mouse if active
      if (mouse.active) {
        ctx.lineWidth = 1.1;
        for (let i = 0; i < particles.length; i++) {
          const pi = particles[i];
          const dx = mouse.x - pi.x;
          const dy = mouse.y - pi.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < mouseRadiusSq) {
            const lineAlpha = (1 - Math.sqrt(distSq) / mouse.radius) * 0.4;
            ctx.beginPath();
            ctx.moveTo(pi.x, pi.y);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.strokeStyle = `rgba(6, 182, 212, ${lineAlpha.toFixed(2)})`;
            ctx.stroke();
          }
        }
      }

      // Update & draw particles
      for (let i = 0; i < particles.length; i++) {
        particles[i].update();
        particles[i].draw();
      }

      // Render Click Shockwaves
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.radius += 5;
        sw.alpha -= 0.03;

        if (sw.alpha <= 0 || sw.radius >= sw.maxRadius) {
          shockwaves.splice(i, 1);
          continue;
        }

        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.strokeStyle = sw.color + sw.alpha.toFixed(2) + ')';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    };

    animationFrameId = requestAnimationFrame(render);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseleave', handleMouseLeave);
      window.removeEventListener('click', handleClick);
      cancelAnimationFrame(animationFrameId);
    };
  }, [mounted]);

  if (!mounted) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: 0,
        opacity: 1
      }}
    />
  );
}


