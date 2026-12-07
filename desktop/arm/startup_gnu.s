/* GNU 语法的最小启动文件：只为在真实编译器下验证导出工程的 main.c。
   导出包给的是 ARM 汇编语法的启动文件，这里换成等价实现，不改变被测代码。 */
  .syntax unified
  .cpu cortex-m3
  .thumb

  .section .isr_vector,"a",%progbits
  .global g_pfnVectors
  .type g_pfnVectors, %object
g_pfnVectors:
  .word 0x20005000
  .word Reset_Handler
  .rept 57
  .word Default_Handler
  .endr
  .size g_pfnVectors, . - g_pfnVectors

  .section .text.Reset_Handler,"ax",%progbits
  .thumb_func
  .global Reset_Handler
Reset_Handler:
  bl SystemInit

  ldr r0, =_sdata
  ldr r1, =_edata
  ldr r2, =_sidata
1:
  cmp r0, r1
  bcs 2f
  ldr r3, [r2], #4
  str r3, [r0], #4
  b 1b
2:
  ldr r0, =_sbss
  ldr r1, =_ebss
  movs r3, #0
3:
  cmp r0, r1
  bcs 4f
  str r3, [r0], #4
  b 3b
4:
  bl main
5:
  b 5b

  .thumb_func
  .global Default_Handler
Default_Handler:
6:
  b 6b
